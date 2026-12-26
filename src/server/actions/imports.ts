"use server";

import { PERSONAL } from "@/lib/mode";
import { DEAL_FIELDS, type DealMapping, type Decisions, MAX_MT5_BYTES, MAX_MT5_ROWS, type Mt5Options } from "@/lib/mt5-import";
import { type ImportFormat, MAX_REPORT_BYTES } from "@/lib/mt5-report";
import { enter, enterInTurn } from "@/server/concurrency";
import { RecordError } from "@/server/dal/core";
import * as dal from "@/server/dal/imports";
import { withSlot } from "@/server/rate-limit";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Importing needs the private workspace." };
  const viewer = await requireUser();
  try {
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

/**
 * P2K.2: reading a large file keeps the processor busy, so files are read two at a time in this process. P2K.4: one per user (each user has
 * one workspace) and the limit per user hold across all server processes.
 */
const READS = { atOnce: 2, waiting: 20, waitMs: 20_000, slotSeconds: 300 } as const;

const BUSY = "Another file of yours is still being checked or imported. Wait for it, then try again. Nothing was imported.";

async function oneFile<T>(viewer: { sub: string }, work: () => Promise<T>): Promise<T> {
  const leaveOwn = enter(`import:${viewer.sub}`, 1);
  if (!leaveOwn) throw new RecordError("limited", BUSY, 10);
  try {
    await limitUser(viewer, "import", "Nothing was imported.");
    const leave = await enterInTurn("import", READS.atOnce, READS.waiting, READS.waitMs);
    if (!leave) throw new RecordError("limited", "TradeAxis is reading other files right now. Try again in a moment. Nothing was imported.", 20);
    try {
      const slot = await withSlot("import", viewer.sub, 1, READS.slotSeconds, work);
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

/**
 * Reads only the expected fields of the untrusted request. Neither the workspace nor the account is part of it (P2I-R2): the server
 * parses the file again and detects its account inside the signed-in owner's workspace.
 */
function importInput(raw: unknown): dal.ImportInput {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const format: ImportFormat = source.format === "html" || source.format === "xlsx" || source.format === "xml" ? source.format : "csv";
  const fileName = typeof source.fileName === "string" ? source.fileName.slice(-1000) : "import.csv";
  if (format !== "csv") {
    // A native MT5 report travels as the file's own bytes and is read again here; nothing the browser read is trusted.
    const data = typeof source.data === "string" ? source.data : invalid("Choose a report file.");
    if (data.length > Math.ceil(MAX_REPORT_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) invalid("The file is too large or damaged.");
    const bytes = new Uint8Array(Buffer.from(data, "base64"));
    if (!bytes.length) invalid("The file is empty.");
    const timeZone = source.options && typeof source.options === "object" ? (source.options as Record<string, unknown>).timeZone : "";
    const options: Mt5Options = { headerLine: 1, timeZone: typeof timeZone === "string" ? timeZone.slice(0, 64) : "", dateOrder: "ymd", decimal: "." };
    const mapping = Object.fromEntries(DEAL_FIELDS.map((f) => [f.key, null])) as DealMapping;
    return { fileName, format, text: "", bytes, mapping, options };
  }
  const text = typeof source.text === "string" ? source.text : invalid("Choose a CSV file.");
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

export async function previewImportAction(input: unknown) {
  return run("preview import", (viewer) => oneFile(viewer, () => dal.previewImport(viewer, importInput(input))));
}

export async function confirmImportAction(input: unknown, digest: unknown, decisions: unknown) {
  return run("confirm import", (viewer) => oneFile(viewer, async () => {
    const checked = importInput(input);
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) invalid("Preview the file again before importing.");
    return dal.confirmImport(viewer, checked, digest as string, decisionsOf(decisions));
  }));
}

export async function listImportsAction() {
  return run("list imports", (viewer) => dal.listImports(viewer));
}
