"use server";

import type { FilePurpose } from "@/lib/attachments";
import { PERSONAL } from "@/lib/mode";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/files";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

/*
 * P2H private files. Same rules as every other action: the verified session first, the workspace found on the server, and ids that only
 * select inside it. The browser never names a workspace, a bucket or a storage path; object keys are generated on the server from ids.
 * Only metadata passes through these actions; the bytes go to the upload route (src/app/api/files/[id]/route.ts).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURPOSES: FilePurpose[] = ["journal", "strategy", "certificate", "receipt", "profile"];

async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Files are saved only in the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const invalid = (error: string): never => {
  throw new RecordError("invalid", error);
};
const knownId = (id: unknown, what = "file"): string => (typeof id === "string" && UUID.test(id) ? id.toLowerCase() : invalid(`This ${what} no longer exists.`));
const text = (value: unknown, max = 500) => (typeof value === "string" ? value.slice(0, max) : "");

function certificateDetails(raw: unknown): dal.CertificateDetails | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const source = raw as Record<string, unknown>;
  return {
    title: text(source.title, 200),
    type: text(source.type, 100),
    accountId: knownId(source.accountId, "account"),
    issuedOn: text(source.issuedOn, 10),
    notes: text(source.notes, 400),
  };
}

/**
 * Reserves one file, or answers `done` when this submission was already saved. No Storage address is returned: the browser sends the
 * bytes to this server (`/api/files/{id}`), which validates and stores them (P2H-R).
 */
export async function reserveUploadAction(input: unknown) {
  return run("reserve file", async (viewer) => {
    await limitUser(viewer, "reserve", "Nothing was saved.");
    const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const purpose = PURPOSES.find((p) => p === source.purpose) ?? invalid("Unknown file purpose.");
    const clientKey = typeof source.clientKey === "string" && /^[A-Za-z0-9:_-]{8,200}$/.test(source.clientKey) ? source.clientKey : invalid("Choose the file again.");
    return dal.reserveFile(viewer, {
      purpose,
      targetId: source.targetId === null || source.targetId === undefined || source.targetId === "" ? null : knownId(source.targetId, "record"),
      clientKey,
      name: text(source.name, 1000),
      mime: text(source.mime, 100),
      size: typeof source.size === "number" ? source.size : NaN,
      category: text(source.category, 40),
      certificate: purpose === "certificate" && !source.targetId ? certificateDetails(source.certificate) : undefined,
    });
  });
}

/** Cancels a reservation whose bytes were not sent. Once validation started, the server finishes it and says so. */
export async function cancelUploadAction(fileId: string) {
  return run("cancel file", (viewer) => dal.cancelFile(viewer, knownId(fileId)));
}

export async function removeFileAction(fileId: string) {
  return run("remove file", (viewer) => dal.removeFile(viewer, knownId(fileId)));
}

/** Short-lived read addresses (5 minutes) for files of this workspace; anything else is left out of the answer. */
export async function fileAddressesAction(ids: unknown, download = false) {
  return run("sign file", async (viewer) => {
    await limitUser(viewer, "address");
    const list = Array.isArray(ids) ? [...new Set(ids.map((id) => knownId(id)))] : invalid("Choose a file.");
    if (list.length > 50 || (download && list.length !== 1)) invalid("Too many files at once.");
    return dal.fileAddresses(viewer, list, download === true);
  });
}

export async function updateCertificateAction(id: string, details: unknown) {
  return run("update certificate", (viewer) => dal.updateCertificate(viewer, knownId(id, "certificate"), certificateDetails(details) ?? invalid("Complete the certificate details.")));
}

export async function removeCertificateAction(id: string) {
  return run("remove certificate", (viewer) => dal.removeCertificate(viewer, knownId(id, "certificate")));
}

/** Retries queued removals and expires abandoned uploads. Says what is still waiting. */
export async function reconcileFilesAction() {
  return run("reconcile files", (viewer) => dal.reconcileFiles(viewer));
}
