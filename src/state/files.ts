"use client";

import { useEffect, useState } from "react";
import { inspectFile, UPLOAD_HEADER, uploadPath, type FilePurpose } from "@/lib/attachments";
import type { Result } from "@/server/actions/results";
import { cancelUploadAction, fileAddressesAction, reserveUploadAction } from "@/server/actions/files";
import type { CertificateDetails, Completed } from "@/server/dal/files";
import { callServer } from "./saved-records";

/**
 * P2H browser side of private files. The bytes go to this app's server, never straight to Storage, and the browser holds no Storage
 * upload authorization (P2H-R). Nothing here ever says Saved before the server's answer for a validated, stored file.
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

type Sent = { status: "answered"; result: Result<Completed> } | { status: "aborted" } | { status: "lost" };

/** Sends the bytes to this app's server (never to Storage), with upload progress. */
function send(fileId: string, file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Sent> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", uploadPath(fileId));
    xhr.setRequestHeader(UPLOAD_HEADER, "1");
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      const body = xhr.response as Result<Completed> | null;
      if (body && typeof body === "object" && typeof body.ok === "boolean") resolve({ status: "answered", result: body });
      else if (xhr.status === 401 || xhr.responseURL.includes("/login")) resolve({ status: "answered", result: fail("Your session ended. Sign in again. Nothing was saved.", "unavailable") });
      else resolve({ status: "lost" });
    };
    xhr.onerror = () => resolve({ status: "lost" });
    xhr.onabort = () => resolve({ status: "aborted" });
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/**
 * One upload, start to finish. The server validates the bytes it receives, stores exactly those and answers with the saved file; only
 * that answer counts as Saved. Cancelling before the bytes arrive removes the reservation.
 */
export async function uploadFile(request: UploadRequest): Promise<Result<Completed>> {
  const { purpose, targetId, file, clientKey, onPhase, signal } = request;
  onPhase?.("pending");
  const problem = await checkLocally(file, purpose);
  if (problem) return fail(`${problem} Nothing was uploaded.`);
  const reserved = await callServer(() =>
    reserveUploadAction({ purpose, targetId, clientKey, name: file.name, mime: file.type, size: file.size, category: request.category, certificate: request.certificate }),
  );
  if (!reserved.ok) return reserved;
  // When an earlier attempt already saved this chosen file ("done"), the server answers with that file and stores nothing.
  const { fileId } = reserved.data;
  onPhase?.("uploading", 0);
  const sent = await send(fileId, file, (fraction) => onPhase?.(fraction >= 1 ? "validating" : "uploading", fraction), signal);
  if (sent.status === "aborted") {
    const cancelled = await callServer(() => cancelUploadAction(fileId));
    if (cancelled.ok && !cancelled.data.cancelled && cancelled.data.status !== "gone") {
      return fail("The file had already reached the server and may have been saved. Reload the page to see it.");
    }
    return fail("Upload cancelled. Nothing was saved.");
  }
  if (sent.status === "lost") return fail("The connection was lost. Nothing was saved. Try again.", "unavailable");
  onPhase?.(sent.result.ok ? "ready" : "failed");
  return sent.result;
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
