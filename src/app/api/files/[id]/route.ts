import { NextResponse, type NextRequest } from "next/server";
import { MB, UPLOAD_HEADER } from "@/lib/attachments";
import { PERSONAL } from "@/lib/mode";
import { describeFailure, type Result } from "@/server/actions/results";
import { storeFile } from "@/server/dal/files";
import { readServerEnv } from "@/server/env";
import { currentViewer } from "@/server/session";

/**
 * P2H-R: the bytes of one reserved file. The browser sends them here, never to Storage: this server validates them in memory and writes
 * exactly those bytes once (src/server/dal/files.ts, `storeFile`). The answer says Saved only for a ready file.
 *
 * Same session rules as every action: the verified owner session, the workspace found on the server, the file id selecting only inside
 * it. Cross-site requests are refused (Origin, Fetch Metadata and a custom header that a plain cross-site form cannot send). The body
 * is read up to the largest approved limit plus one byte; anything larger is refused without reading on.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The largest approved limit (journal, certificate, receipt). Each purpose's own limit is applied to the bytes by `storeFile`. */
const MAX_BODY = 3 * MB;

const answer = <T,>(result: Result<T>, status = 200) => NextResponse.json(result, { status, headers: { "cache-control": "private, no-store" } });
const refuse = (status: number, code: "invalid" | "denied" | "unavailable", error: string) => answer({ ok: false, code, error }, status);

function sameOrigin(request: NextRequest): boolean {
  if (request.headers.get(UPLOAD_HEADER) !== "1") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([readServerEnv().appUrl, request.nextUrl.origin]);
  return allowed.has(origin);
}

/** Reads at most `limit + 1` bytes, so an oversized body is known to be oversized without holding all of it. */
async function readCapped(request: NextRequest, limit: number): Promise<Uint8Array | "too-large"> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return "too-large";
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!PERSONAL) return refuse(404, "unavailable", "Files are saved only in the private workspace.");
  if (!sameOrigin(request)) return refuse(403, "denied", "This upload was refused. Reload the page and try again.");
  const viewer = await currentViewer();
  if (!viewer) return refuse(401, "denied", "Your session ended. Sign in again. Nothing was saved.");
  const { id } = await params;
  if (!UUID.test(id)) return refuse(404, "invalid", "This upload no longer exists. Choose the file again.");
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_BODY) return refuse(413, "invalid", `The file is larger than ${MAX_BODY / MB} MB. Nothing was saved.`);

  const bytes = await readCapped(request, MAX_BODY).catch(() => null);
  if (bytes === null) return refuse(400, "unavailable", "The connection was lost. Nothing was saved. Try again.");
  if (bytes === "too-large") return refuse(413, "invalid", `The file is larger than ${MAX_BODY / MB} MB. Nothing was saved.`);
  try {
    return answer({ ok: true, data: await storeFile(viewer, id.toLowerCase(), bytes) });
  } catch (error) {
    const failure = describeFailure("store file", error);
    return answer(failure, failure.ok ? 200 : failure.code === "unavailable" ? 503 : failure.code === "denied" ? 403 : 409);
  }
}
