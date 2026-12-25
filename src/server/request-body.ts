import "server-only";

export type Body = { bytes: Uint8Array } | { refused: "too-large" | "interrupted" };

/** A sender that stops in the middle of a message must not hold it open. */
const READ_MS = 30_000;

/**
 * Reads a request body up to `limit` bytes (P2K.2: the only way a route handler reads one). A body that declares or sends more is refused
 * without reading on, and one that is not complete after `timeoutMs` counts as interrupted.
 */
export async function readBody(request: Request, limit: number, timeoutMs = READ_MS): Promise<Body> {
  const declared = Number(request.headers.get("content-length") ?? NaN);
  if (declared > limit) return { refused: "too-large" };
  const reader = request.body?.getReader();
  if (!reader) return { bytes: new Uint8Array() };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), timeoutMs);
  });
  const stop = (refused: "too-large" | "interrupted"): Body => {
    void reader.cancel().catch(() => undefined);
    return { refused };
  };
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late]);
      if (next === "late") return stop("interrupted");
      if (next.done) break;
      total += next.value.byteLength;
      if (total > limit) return stop("too-large");
      chunks.push(next.value);
    }
  } catch {
    return { refused: "interrupted" };
  } finally {
    clearTimeout(timer);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}
