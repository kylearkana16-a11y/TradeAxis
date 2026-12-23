"use client";

import { useEffect, useState } from "react";
import { inspectFile, type FilePurpose } from "@/lib/attachments";
import type { Result } from "@/server/actions/results";
import { cancelUploadAction, completeUploadAction, fileAddressesAction, reserveUploadAction } from "@/server/actions/files";
import type { CertificateDetails, Completed } from "@/server/dal/files";
import { callServer } from "./saved-records";

/**
 * P2H browser side of private files. The bytes go straight to Storage with a one-time address from the server; the server then reads
 * them back and decides. Nothing here ever says Saved before the server's completion answer.
 */

export type UploadPhase = "pending" | "uploading" | "validating" | "ready" | "failed";

export interface UploadRequest {
  purpose: FilePurpose;
  targetId: string | null;
  file: File;
  /** Chosen once per selected file: a retry or a double submission reuses it, so the server keeps one reservation. */
  clientKey: string;
  category?: string;
  certificate?: CertificateDetails;
  onPhase?: (phase: UploadPhase, progress?: number) => void;
  signal?: AbortSignal;
}

const fail = (error: string, code: "invalid" | "unavailable" = "invalid"): Result<never> => ({ ok: false, code, error });

/** Early check in the browser with the server's own rules. The server repeats it on the stored bytes. */
export async function checkLocally(file: File, purpose: FilePurpose): Promise<string | null> {
  try {
    const result = inspectFile(new Uint8Array(await file.arrayBuffer()), { name: file.name, mime: file.type }, purpose);
    return result.ok ? null : result.error;
  } catch {
    return "The file could not be read.";
  }
}

function put(url: string, file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<"ok" | "aborted" | number> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("apikey", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "");
    xhr.setRequestHeader("content-type", file.type);
    xhr.setRequestHeader("x-upsert", "false");
    // Private evidence: no shared cache may keep it.
    xhr.setRequestHeader("cache-control", "no-store");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? "ok" : xhr.status);
    xhr.onerror = () => resolve(0);
    xhr.onabort = () => resolve("aborted");
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/** One upload, start to finish. Cancelling removes the reservation and any partial object. */
export async function uploadFile(request: UploadRequest): Promise<Result<Completed>> {
  const { purpose, targetId, file, clientKey, onPhase, signal } = request;
  onPhase?.("pending");
  const problem = await checkLocally(file, purpose);
  if (problem) return fail(`${problem} Nothing was uploaded.`);
  const reserved = await callServer(() =>
    reserveUploadAction({ purpose, targetId, clientKey, name: file.name, mime: file.type, size: file.size, category: request.category, certificate: request.certificate }),
  );
  if (!reserved.ok) return reserved;
  const { fileId } = reserved.data;
  if ("uploadUrl" in reserved.data) {
    onPhase?.("uploading", 0);
    const sent = await put(reserved.data.uploadUrl, file, (f) => onPhase?.("uploading", f), signal);
    if (sent === "aborted") {
      await callServer(() => cancelUploadAction(fileId));
      return fail("Upload cancelled. Nothing was saved.");
    }
    // 409: the object already exists from an earlier attempt of this same submission; completion checks it.
    if (sent !== "ok" && sent !== 409) {
      const reason = sent === 413 ? "Storage refused the file: it is too large or the storage space is full." : sent === 0 ? "The connection was lost." : `Storage answered ${sent}.`;
      return fail(`${reason} Nothing was saved. Try again.`, sent === 413 ? "invalid" : "unavailable");
    }
  }
  onPhase?.("validating");
  const done = await callServer(() => completeUploadAction(fileId, request.certificate));
  onPhase?.(done.ok ? "ready" : "failed");
  return done;
}

/* Short-lived read addresses. Kept in memory only, never in browser storage, and asked for again shortly before they expire. */

interface Address {
  url: string;
  expires: number;
}
const addresses = new Map<string, Address>();
const waiting = new Map<string, Promise<Address | null>>();

async function fetchAddresses(ids: string[]): Promise<void> {
  const result = await callServer(() => fileAddressesAction(ids));
  for (const id of ids) addresses.delete(id);
  if (result.ok) for (const a of result.data) addresses.set(a.id, { url: a.url, expires: Date.parse(a.expiresAt) });
}

/** Ids asked for within one moment go to the server in one request. */
let batch: Map<string, ((address: Address | null) => void)[]> | null = null;

async function flush() {
  const current = batch!;
  batch = null;
  const ids = [...current.keys()];
  for (let i = 0; i < ids.length; i += 50) await fetchAddresses(ids.slice(i, i + 50));
  for (const [id, resolvers] of current) {
    waiting.delete(id);
    for (const resolve of resolvers) resolve(addresses.get(id) ?? null);
  }
}

function addressOf(id: string): Promise<Address | null> {
  const known = addresses.get(id);
  if (known && known.expires > Date.now() + 5_000) return Promise.resolve(known);
  const pending = waiting.get(id);
  if (pending) return pending;
  const promise = new Promise<Address | null>((resolve) => {
    if (!batch) {
      batch = new Map();
      setTimeout(flush, 10);
    }
    const resolvers = batch.get(id) ?? [];
    resolvers.push(resolve);
    batch.set(id, resolvers);
  });
  waiting.set(id, promise);
  return promise;
}

/** Forgets an address, for example after the image failed to load with it (expired or removed). */
export const forgetAddress = (id: string) => addresses.delete(id);

export type AddressState = { status: "loading" } | { status: "ready"; url: string } | { status: "unavailable" };

/** The current address of a private file, renewed before it expires. `attempt` asks again after a failed load. */
export function useFileAddress(fileId: string | undefined, attempt = 0): AddressState {
  const [state, setState] = useState<AddressState & { id?: string; attempt?: number }>({ status: "loading" });
  useEffect(() => {
    if (!fileId) return;
    let live = true;
    let renew: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const address = await addressOf(fileId);
      if (!live) return;
      setState(address ? { status: "ready", url: address.url, id: fileId, attempt } : { status: "unavailable", id: fileId, attempt });
      if (address) renew = setTimeout(load, Math.max(10_000, address.expires - Date.now() - 10_000));
    };
    void load();
    return () => {
      live = false;
      clearTimeout(renew);
    };
  }, [fileId, attempt]);
  if (!fileId) return { status: "unavailable" };
  return state.id === fileId && state.attempt === attempt ? state : { status: "loading" };
}

/** Opens a fresh download address (5 minutes, saves under the original name). */
export async function downloadPrivateFile(fileId: string): Promise<Result<true>> {
  const result = await callServer(() => fileAddressesAction([fileId], true));
  if (!result.ok) return result;
  const address = result.data[0];
  if (!address) return fail("This file is no longer available.");
  const link = document.createElement("a");
  link.href = address.url;
  link.rel = "noopener";
  link.click();
  return { ok: true, data: true };
}

/** Opens a PDF or image in a new tab with a fresh read address. */
export async function openPrivateFile(fileId: string): Promise<Result<true>> {
  const opened = window.open("about:blank", "_blank");
  const result = await callServer(() => fileAddressesAction([fileId]));
  const address = result.ok ? result.data[0] : undefined;
  if (!address) {
    opened?.close();
    return result.ok ? fail("This file is no longer available.") : result;
  }
  if (opened) {
    opened.opener = null;
    opened.location.href = address.url;
  } else window.location.assign(address.url);
  return { ok: true, data: true };
}

export const newClientKey = () => crypto.randomUUID();
