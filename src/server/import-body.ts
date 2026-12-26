import "server-only";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { IMPORT_BODY_BYTES, IMPORT_META_BYTES } from "@/lib/import-transfer";
import { MAX_REPORT_BYTES } from "@/lib/mt5-report";

const unpack = promisify(gunzip);

export type Unpacked = { meta: Record<string, unknown>; file: Uint8Array } | { refused: "damaged" | "too-large" };

/** Opens what `packImport` made. Unpacking stops at the limit, however small the packed body was. */
export async function unpackImport(body: Uint8Array): Promise<Unpacked> {
  let bytes: Buffer;
  try {
    bytes = await unpack(body, { maxOutputLength: IMPORT_BODY_BYTES });
  } catch (error) {
    return { refused: (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "too-large" : "damaged" };
  }
  const end = bytes.subarray(0, IMPORT_META_BYTES).indexOf(10);
  if (end < 0) return { refused: "damaged" };
  const file = bytes.subarray(end + 1);
  if (file.length > MAX_REPORT_BYTES) return { refused: "too-large" };
  try {
    const meta: unknown = JSON.parse(bytes.toString("utf8", 0, end));
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) return { refused: "damaged" };
    return { meta: meta as Record<string, unknown>, file: new Uint8Array(file.buffer, file.byteOffset, file.length) };
  } catch {
    return { refused: "damaged" };
  }
}
