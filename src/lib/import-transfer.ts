import type { Result } from "@/server/actions/results";
import { MAX_REPORT_BYTES } from "@/lib/mt5-report";

/**
 * P2K.6: how a report travels to `/api/imports`: one line of JSON (names and settings), then the file's own bytes, packed together with
 * gzip. A hosting provider accepts request bodies up to 4.5 MB, and MT5's text formats pack to a small part of their size. The server
 * unpacks into memory with a hard limit and stores nothing, so there is no temporary copy to protect or to clean up.
 */
export const IMPORT_HEADER = "x-tradeaxis-import";
export const IMPORT_STEPS = ["preview", "confirm"] as const;
export type ImportStep = (typeof IMPORT_STEPS)[number];
/** Settings and up to 5,000 decisions on possible matches. */
export const IMPORT_META_BYTES = 512 * 1024;
/** The largest request, packed or not: gzip can add a few bytes to a file that does not pack. */
export const IMPORT_BODY_BYTES = MAX_REPORT_BYTES + IMPORT_META_BYTES;

export async function packImport(meta: object, file: Uint8Array | string): Promise<Blob> {
  const packed = new Blob([`${JSON.stringify(meta)}\n`, file as BlobPart]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(packed).blob();
}

const refused = (error: string, code: "invalid" | "denied" | "unavailable" = "unavailable"): Result<never> => ({ ok: false, code, error });

/** Sends one file to be checked or imported. The answer is the server's; nothing is said to be imported without one. */
export async function sendImport<T>(step: ImportStep, meta: object, file: Uint8Array | string): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/imports/${step}`, {
      method: "POST",
      headers: { [IMPORT_HEADER]: "1", "content-type": "application/octet-stream" },
      body: await packImport(meta, file),
    });
  } catch {
    return refused(
      step === "preview"
        ? "The server could not be reached. Nothing was imported. Check the connection and try again."
        : "The connection was lost before the server answered. Check the file again: records that were saved show as duplicates.",
    );
  }
  const answer: unknown = await response.json().catch(() => null);
  if (answer && typeof answer === "object" && typeof (answer as Result<T>).ok === "boolean") return answer as Result<T>;
  // First: the sign-in page an ended session leads to refuses large bodies too.
  if (response.redirected || response.status === 401) return refused("Your session ended. Sign in again. Nothing was imported.", "denied");
  // The hosting provider refused the size before TradeAxis saw the request. Only a workbook with pictures can stay that large.
  if (response.status === 413) return refused("This file is too large to send. In MT5, save the same report as HTML and choose that file. Nothing was imported.", "invalid");
  return refused(step === "preview" ? "The file could not be checked. Try again in a moment. Nothing was imported." : "The server did not answer. Check the file again: records that were saved show as duplicates.");
}
