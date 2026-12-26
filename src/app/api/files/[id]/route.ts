import { NextResponse, type NextRequest } from "next/server";
import { MB, UPLOAD_HEADER } from "@/lib/attachments";
import { PERSONAL } from "@/lib/mode";
import { enter } from "@/server/concurrency";
import { readBody } from "@/server/request-body";
import { describeFailure, type Result } from "@/server/actions/results";
import { storeFile } from "@/server/dal/files";
import { readServerEnv } from "@/server/env";
import { currentViewer } from "@/server/session";
import { takeRate, withSlot } from "@/server/rate-limit";
import { waitText } from "@/lib/usage";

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
/** Long enough for 3 MB over a slow mobile connection. */
const UPLOAD_MS = 3 * 60_000;

const answer = <T,>(result: Result<T>, status = 200) =>
  NextResponse.json(result, { status, headers: { "cache-control": "private, no-store", ...(!result.ok && result.retryAfter && { "retry-after": String(result.retryAfter) }) } });
const refuse = (status: number, code: "invalid" | "denied" | "unavailable" | "limited", error: string, retryAfter?: number) => answer({ ok: false, code, error, retryAfter }, status);

function sameOrigin(request: NextRequest): boolean {
  if (request.headers.get(UPLOAD_HEADER) !== "1") return false;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const allowed = new Set([readServerEnv().appUrl, request.nextUrl.origin]);
  return allowed.has(origin);
}

/** Uploads of one user (each has one workspace) at the same time, across all server processes (P2K.4). A page sends one after another. */
const UPLOADS_AT_ONCE = 2;
/** Longer than receiving, writing and reading back can take together. */
const SLOT_SECONDS = 420;
const BUSY = "Two files are being saved already. Wait for them, then try again. Nothing was saved.";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!PERSONAL) return refuse(404, "unavailable", "Files are saved only in the private workspace.");
  if (!sameOrigin(request)) return refuse(403, "denied", "This upload was refused. Reload the page and try again.");
  const viewer = await currentViewer();
  if (!viewer) return refuse(401, "denied", "Your session ended. Sign in again. Nothing was saved.");
  const { id } = await params;
  if (!UUID.test(id)) return refuse(404, "invalid", "This upload no longer exists. Choose the file again.");
  const leave = enter(`upload:${viewer.sub}`, UPLOADS_AT_ONCE);
  if (!leave) return refuse(429, "limited", BUSY, 10);
  try {
    const verdict = await takeRate("upload", viewer.sub);
    if (!verdict.ok) return refuse(429, "limited", `Too many uploads in a short time. ${waitText(verdict.retryAfter)}, then try again. Nothing was saved.`, verdict.retryAfter);
    const slot = await withSlot("upload", viewer.sub, UPLOADS_AT_ONCE, SLOT_SECONDS, () => receive(request, viewer, id.toLowerCase()));
    return slot ? slot.done : refuse(429, "limited", BUSY, 10);
  } finally {
    leave();
  }
}

async function receive(request: NextRequest, viewer: { sub: string }, id: string) {
  try {
    const body = await readBody(request, MAX_BODY, UPLOAD_MS);
    if ("refused" in body) {
      return body.refused === "too-large"
        ? refuse(413, "invalid", `The file is larger than ${MAX_BODY / MB} MB. Nothing was saved.`)
        : refuse(400, "unavailable", "The connection was lost. Nothing was saved. Try again.");
    }
    return answer({ ok: true, data: await storeFile(viewer, id, body.bytes) });
  } catch (error) {
    const failure = describeFailure("store file", error);
    return answer(failure, failure.ok ? 200 : failure.code === "unavailable" ? 503 : failure.code === "denied" ? 403 : failure.code === "limited" ? 429 : 409);
  }
}
