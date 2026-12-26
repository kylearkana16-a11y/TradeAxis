import type { NextRequest } from "next/server";
import type { LiveEvent } from "@/lib/connector/live";
import { PERSONAL } from "@/lib/mode";
import { workspaceIdOf } from "@/server/dal/connector";
import { follow } from "@/server/live-hub";
import { takeRate } from "@/server/rate-limit";
import { currentViewer } from "@/server/session";

/**
 * P2J-R1-R: pushes the signed-in owner's live pictures to an open page (server-sent events, one direction, same origin). Nothing is read
 * from the database after the start. The stream ends after about five minutes so that the page reconnects through a fresh session check.
 */
export const dynamic = "force-dynamic";
/** The host ends a function after `maxDuration` seconds; the stream closes itself before that. */
export const maxDuration = 300;
const LIFETIME_MS = 285_000;
const PING_MS = 15_000;
const refused = (status: number, retryAfter?: number) =>
  new Response(null, { status, headers: { "cache-control": "no-store", ...(retryAfter !== undefined && { "retry-after": String(retryAfter) }) } });

export async function GET(request: NextRequest) {
  if (!PERSONAL) return refused(404);
  const viewer = await currentViewer();
  if (!viewer) return refused(401);
  const verdict = await takeRate("stream", viewer.sub);
  if (!verdict.ok) return refused(429, verdict.retryAfter);
  let workspaceId: string;
  try {
    workspaceId = await workspaceIdOf(viewer);
  } catch {
    return refused(503);
  }
  let close = () => {};
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (text: string) => {
        // A page that stopped reading is dropped instead of queueing messages for it; it reconnects and gets the newest picture.
        if ((controller.desiredSize ?? 0) < -1_000) return close();
        controller.enqueue(encoder.encode(text));
      };
      const send = (event: LiveEvent) => write(`data: ${JSON.stringify(event)}\n\n`);
      const followed = follow(workspaceId, send);
      const ping = setInterval(() => write(": ping\n\n"), PING_MS);
      const end = setTimeout(() => close(), LIFETIME_MS);
      let open = true;
      close = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        clearTimeout(end);
        followed?.stop();
        request.signal.removeEventListener("abort", close);
        try {
          controller.close();
        } catch {
          // The browser had already closed it.
        }
      };
      if (!followed || request.signal.aborted) return close();
      request.signal.addEventListener("abort", close);
      send(followed.start);
    },
    cancel: () => close(),
  });
  // no-transform: a compressing server or proxy would hold small messages back.
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
