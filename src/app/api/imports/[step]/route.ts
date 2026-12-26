import { NextResponse, type NextRequest } from "next/server";
import { IMPORT_BODY_BYTES, IMPORT_HEADER, IMPORT_STEPS, type ImportStep } from "@/lib/import-transfer";
import { MAX_REPORT_MB } from "@/lib/mt5-report";
import { PERSONAL } from "@/lib/mode";
import type { FailureCode, Result } from "@/server/actions/results";
import { unpackImport } from "@/server/import-body";
import { importFile } from "@/server/import-run";
import { fromOwnPage } from "@/server/origin";
import { readBody } from "@/server/request-body";
import { currentViewer } from "@/server/session";

/**
 * P2K.6: checks (`preview`) or imports (`confirm`) one MT5 report or CSV file. Raw bytes instead of a server action, whose base64 made a
 * file a third larger and passed the hosting limit at about 3.3 MB. The file stays in memory for this one request: both steps read it from
 * the start, and nothing the browser worked out is trusted (src/server/dal/imports.ts).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Long enough for the largest file over a slow mobile connection. */
const UPLOAD_MS = 3 * 60_000;
const STATUS: Record<FailureCode, number> = { invalid: 422, duplicate: 409, missing: 404, changed: 409, dependent: 409, denied: 401, limited: 429, unavailable: 503 };

function answer<T>(result: Result<T>, status = result.ok ? 200 : STATUS[result.code]) {
  const wait = !result.ok && result.retryAfter;
  return NextResponse.json(result, { status, headers: { "cache-control": "private, no-store", ...(wait && { "retry-after": String(wait) }) } });
}
const refuse = (status: number, code: FailureCode, error: string) => answer({ ok: false, code, error: `${error} Nothing was imported.` }, status);

export async function POST(request: NextRequest, { params }: { params: Promise<{ step: string }> }) {
  if (!PERSONAL) return refuse(404, "unavailable", "Importing needs the private workspace.");
  if (request.headers.get(IMPORT_HEADER) !== "1" || !fromOwnPage(request)) return refuse(403, "denied", "This request was refused. Reload the page and try again.");
  const viewer = await currentViewer();
  if (!viewer) return refuse(401, "denied", "Your session ended. Sign in again.");
  const { step } = await params;
  if (!IMPORT_STEPS.includes(step as ImportStep)) return refuse(404, "invalid", "This address does not exist.");
  return answer(
    // The limits come before the body is read, so a refused user costs no memory.
    await importFile(viewer, step as ImportStep, async () => {
      const body = await readBody(request, IMPORT_BODY_BYTES, UPLOAD_MS);
      const opened = "refused" in body ? body : await unpackImport(body.bytes);
      if (!("refused" in opened)) return opened;
      return opened.refused === "too-large" ? `Choose a report file up to ${MAX_REPORT_MB} MB.` : "The file did not arrive completely. Try again.";
    }),
  );
}
