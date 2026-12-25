import type { NextRequest } from "next/server";
import { CAPTURE, UPLOAD_TICKET, UPLOAD_TICKET_HEADER } from "@/lib/connector/capture";
import { countDenied, deviceGate } from "@/server/connector-gate";
import { answer, refuse } from "@/server/connector-route";
import { receiveCapture } from "@/server/dal/captures";

/**
 * P2J-R1: the bytes of one authorized screenshot, sent once with its single-use ticket. Read up to the authorized maximum plus one byte;
 * anything larger is refused without reading on. Validation, checksum and the single-use update happen in `receiveCapture`.
 */
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readCapped(request: NextRequest, limit: number): Promise<Uint8Array | "too-large" | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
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
  } catch {
    return null;
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = deviceGate(request);
  if ("refusal" in gate) return gate.refusal;
  const { id } = await params;
  const ticket = request.headers.get(UPLOAD_TICKET_HEADER) ?? "";
  if (!UUID.test(id) || !UPLOAD_TICKET.test(ticket)) return refuse(409, "missing", "This upload is not authorized. Nothing was saved.");
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > CAPTURE.maxBytes) return refuse(413, "too_large", "The screenshot is larger than 3 MB. Nothing was saved.");
  const bytes = await readCapped(request, CAPTURE.maxBytes);
  if (bytes === null) return refuse(400, "interrupted", "The upload was interrupted. Nothing was saved; the connector tries again.");
  if (bytes === "too-large") return refuse(413, "too_large", "The screenshot is larger than 3 MB. Nothing was saved.");
  try {
    const result = await receiveCapture(gate.hash, id.toLowerCase(), ticket, bytes);
    if (countDenied(result.status, gate.client)) return refuse(429, "rate", "Too many refused requests. Wait 10 minutes.");
    return answer(result.status, result.body);
  } catch (error) {
    console.error("capture upload failed:", (error as Error).name);
    return refuse(503, "unavailable", "TradeAxis could not save this screenshot. The connector tries again.");
  }
}
