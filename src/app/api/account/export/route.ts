import { NextResponse, type NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { exportData } from "@/server/dal/identity";
import { SessionEnded } from "@/server/db";
import { takeRate } from "@/server/rate-limit";
import { currentViewer } from "@/server/session";

/** P2K.5: the signed-in user's own data as a JSON file. A failure in the middle breaks the download off, so a partial file never looks complete. */
export const dynamic = "force-dynamic";

const refuse = (status: number, error: string, retryAfter?: number) =>
  NextResponse.json({ ok: false, error }, { status, headers: { "cache-control": "private, no-store", ...(retryAfter && { "retry-after": String(retryAfter) }) } });

export async function GET(request: NextRequest) {
  if (!PERSONAL) return refuse(404, "The export needs a private workspace.");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return refuse(403, "Start the export from Settings.");
  const viewer = await currentViewer();
  if (!viewer) return refuse(401, "Sign in again.");
  const verdict = await takeRate("export", viewer.sub);
  if (!verdict.ok) return refuse(429, "Too many exports in a short time. Try again later.", verdict.retryAfter);
  const parts = exportData(viewer);
  let first: IteratorResult<string>;
  try {
    first = await parts.next();
  } catch (error) {
    if (error instanceof SessionEnded) return refuse(401, "Sign in again.");
    console.error(`export: not started (${(error as { code?: string })?.code ?? (error as Error)?.name})`);
    return refuse(503, "The export could not be started. Try again in a moment.");
  }
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(encoder.encode(first.value)),
    async pull(controller) {
      try {
        const next = await parts.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      } catch (error) {
        console.error(`export: broken off (${(error as { code?: string })?.code ?? (error as Error)?.name})`);
        controller.error(new Error("export failed"));
      }
    },
    cancel: () => void parts.return(undefined),
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(body, {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="tradeaxis-export-${day}.json"`, "cache-control": "private, no-store" },
  });
}
