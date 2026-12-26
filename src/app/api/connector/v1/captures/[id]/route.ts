import type { NextRequest } from "next/server";
import { CAPTURE, UPLOAD_TICKET, UPLOAD_TICKET_HEADER } from "@/lib/connector/capture";
import { deviceAnswer, deviceGate } from "@/server/connector-gate";
import { refuse } from "@/server/connector-route";
import { receiveCapture } from "@/server/dal/captures";
import { readBody } from "@/server/request-body";

/**
 * P2J-R1: the bytes of one authorized screenshot, sent once with its single-use ticket. Read up to the authorized maximum plus one byte;
 * anything larger is refused without reading on. Validation, checksum and the single-use update happen in `receiveCapture`.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deviceGate(request, { rate: "capture", atOnce: 2 });
  if ("refusal" in gate) return gate.refusal;
  try {
    const { id } = await params;
    const ticket = request.headers.get(UPLOAD_TICKET_HEADER) ?? "";
    if (!UUID.test(id) || !UPLOAD_TICKET.test(ticket)) return refuse(409, "missing", "This upload is not authorized. Nothing was saved.");
    const body = await readBody(request, CAPTURE.maxBytes);
    if ("refused" in body) {
      return body.refused === "too-large"
        ? refuse(413, "too_large", "The screenshot is larger than 3 MB. Nothing was saved.")
        : refuse(400, "interrupted", "The upload was interrupted. Nothing was saved; the connector tries again.");
    }
    return await deviceAnswer(gate, await receiveCapture(gate.hash, id.toLowerCase(), ticket, body.bytes));
  } catch (error) {
    console.error("capture upload failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save this screenshot. The connector tries again.");
  } finally {
    gate.done();
  }
}
