import "server-only";
import type { ImportStep } from "@/lib/import-transfer";
import { DEAL_FIELDS, type DealMapping, type Decisions, MAX_MT5_BYTES, MAX_MT5_ROWS, type Mt5Options } from "@/lib/mt5-import";
import type { ImportFormat } from "@/lib/mt5-report";
import { enter, enterInTurn } from "@/server/concurrency";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/imports";
import { withSlot } from "@/server/rate-limit";
import type { Viewer } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./actions/results";

export type ImportPreview = Awaited<ReturnType<typeof dal.previewImport>>;
export type ImportSaved = Awaited<ReturnType<typeof dal.confirmImport>>;

/**
 * P2K.2: reading a large file keeps the processor busy, so files are read two at a time in this process. P2K.4: one per user (each user has
 * one workspace) and the limit per user hold across all server processes.
 */
const READS = { atOnce: 2, waiting: 20, waitMs: 20_000, slotSeconds: 300 } as const;

const BUSY = "Another file of yours is still being checked or imported. Wait for it, then try again. Nothing was imported.";

/** The file arrives before its turn to be read, so a slow sender keeps nobody else waiting. */
async function oneFile<F, T>(viewer: { sub: string }, receive: () => Promise<F>, work: (file: F) => Promise<T>): Promise<T> {
  const leaveOwn = enter(`import:${viewer.sub}`, 1);
  if (!leaveOwn) throw new RecordError("limited", BUSY, 10);
  try {
    await limitUser(viewer, "import", "Nothing was imported.");
    const file = await receive();
    const leave = await enterInTurn("import", READS.atOnce, READS.waiting, READS.waitMs);
    if (!leave) throw new RecordError("limited", "TradeAxis is reading other files right now. Try again in a moment. Nothing was imported.", 20);
    try {
      const slot = await withSlot("import", viewer.sub, 1, READS.slotSeconds, () => work(file));
      if (!slot) throw new RecordError("limited", BUSY, 10);
      return slot.done;
    } finally {
      leave();
    }
  } finally {
    leaveOwn();
  }
}

const invalid = (error: string): never => {
  throw new RecordError("invalid", error);
};

/** The browser already turned a CSV file of any encoding into text and sends that as UTF-8. */
function csvText(file: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file);
  } catch {
    return invalid("The file is damaged.");
  }
}

/**
 * Reads only the expected fields of the untrusted request. Neither the workspace nor the account is part of it (P2I-R2): the server
 * parses the file again and detects its account inside the signed-in owner's workspace.
 */
function importInput(source: Record<string, unknown>, file: Uint8Array): dal.ImportInput {
  const format: ImportFormat = source.format === "html" || source.format === "xlsx" || source.format === "xml" ? source.format : "csv";
  const fileName = typeof source.fileName === "string" ? source.fileName.slice(-1000) : "import.csv";
  if (!file.length) invalid("The file is empty.");
  if (format !== "csv") {
    // A native MT5 report is the file's own bytes and is read again here; nothing the browser read is trusted.
    const timeZone = source.options && typeof source.options === "object" ? (source.options as Record<string, unknown>).timeZone : "";
    const options: Mt5Options = { headerLine: 1, timeZone: typeof timeZone === "string" ? timeZone.slice(0, 64) : "", dateOrder: "ymd", decimal: "." };
    const mapping = Object.fromEntries(DEAL_FIELDS.map((f) => [f.key, null])) as DealMapping;
    return { fileName, format, text: "", bytes: file, mapping, options };
  }
  const text = csvText(file);
  if (!text.trim()) invalid("The file is empty.");
  if (text.length > MAX_MT5_BYTES) invalid("The file is too large.");
  const rawMapping = (source.mapping && typeof source.mapping === "object" ? source.mapping : {}) as Record<string, unknown>;
  const mapping = Object.fromEntries(
    DEAL_FIELDS.map((f) => {
      const value = rawMapping[f.key];
      return [f.key, typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 500 ? value : null];
    }),
  ) as DealMapping;
  const rawOptions = (source.options && typeof source.options === "object" ? source.options : {}) as Record<string, unknown>;
  const options: Mt5Options = {
    headerLine: typeof rawOptions.headerLine === "number" ? rawOptions.headerLine : 0,
    timeZone: typeof rawOptions.timeZone === "string" ? rawOptions.timeZone.slice(0, 64) : "",
    dateOrder: rawOptions.dateOrder === "dmy" || rawOptions.dateOrder === "mdy" ? rawOptions.dateOrder : "ymd",
    decimal: rawOptions.decimal === "," ? "," : ".",
  };
  return { fileName, format, text, bytes: null, mapping, options };
}

function decisionsOf(raw: unknown): Decisions {
  if (!raw || typeof raw !== "object") return {};
  const out: Decisions = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_MT5_ROWS)) {
    if (/^POSITION:\d{1,20}$/.test(key) && (value === "import" || value === "keep")) out[key] = value;
  }
  return out;
}

/** One step for one user. `receive` gives the opened request, or why it was refused; it runs only once the user's limits let it. */
export async function importFile(
  viewer: Pick<Viewer, "sub">, step: ImportStep, receive: () => Promise<{ meta: Record<string, unknown>; file: Uint8Array } | string>,
): Promise<Result<ImportPreview | ImportSaved>> {
  try {
    const data = await oneFile<Awaited<ReturnType<typeof receive>>, ImportPreview | ImportSaved>(viewer, receive, async (received) => {
      if (typeof received === "string") return invalid(`${received} Nothing was imported.`);
      const { meta, file } = received;
      const input = importInput(meta, file);
      if (step === "preview") return dal.previewImport(viewer, input);
      const { digest } = meta;
      if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) return invalid("Preview the file again before importing.");
      return dal.confirmImport(viewer, input, digest, decisionsOf(meta.decisions));
    });
    return { ok: true, data };
  } catch (error) {
    return describeFailure(`${step} import`, error);
  }
}
