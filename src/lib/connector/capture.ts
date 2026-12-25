/**
 * P2J-R1: automatic chart screenshots from the TradeAxis Connector. The connector captures one MT5 chart per broker deal (entry or exit)
 * only while the signed-in owner's consent for that account is on, then asks this server for a single-use upload ticket naming the exact
 * deal, side, checksum and size, and sends the bytes once against it. Nothing here can name another account, a file path or a Storage key.
 */

export const CAPTURE = {
  /** A ticket is valid this long and once. */
  ticketSeconds: 120,
  /** The largest screenshot, the P2H journal limit. */
  maxBytes: 3 * 1024 * 1024,
  /** Validated bytes wait for the owner's session at most this long (an entry of a still-open position waits for its trade). */
  holdDays: 30,
  /** At most this many bytes and captures wait per workspace; more are refused until some are published (the connector retries). */
  holdBytes: 30 * 1024 * 1024,
  holdCount: 200,
  /** Captures published per page request, so a page never waits long. */
  publishPerRequest: 3,
  /** A capture that fails to publish this many times is given up (failed), never retried forever. */
  maxAttempts: 5,
  /** A capture time may be at most this far ahead of the server clock (PC clock drift) and at most `holdDays` old. */
  clockSkewMs: 5 * 60_000,
} as const;

export const CAPTURE_SIDES = ["entry", "exit"] as const;
export type CaptureSide = (typeof CAPTURE_SIDES)[number];
/** Why the connector could not capture: reported instead of attaching an unrelated or misleading image. */
export const UNAVAILABLE_REASONS = ["chart_unavailable", "capture_failed", "timeout", "queue_full", "busy"] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];
/** What the connector reports about its screenshot component. */
export const CAPTURE_STATUSES = ["disabled", "not_installed", "ready", "unavailable", "failed", "not_permitted"] as const;
export type CaptureStatus = (typeof CAPTURE_STATUSES)[number];

export const UPLOAD_TICKET_HEADER = "x-tradeaxis-upload-ticket";
export const UPLOAD_TICKET = /^taup_[A-Za-z0-9_-]{43}$/;

/** Which deal entries a side may name: an entry is an opening deal; an exit closes all or part of a position (or reverses it). */
export const SIDE_ENTRIES: Record<CaptureSide, readonly string[]> = { entry: ["in"], exit: ["out", "outby", "inout"] };

export const UNAVAILABLE_LABEL: Record<UnavailableReason | "limit" | "failed" | "expired" | "withdrawn" | "rejected", string> = {
  chart_unavailable: "the symbol's chart could not be opened in MT5",
  capture_failed: "MT5 did not save the chart image",
  timeout: "MT5 did not finish the chart image in time",
  queue_full: "too many executions arrived at once and the capture queue was full",
  busy: "MT5 was still capturing earlier executions and could not capture this one within 60 seconds",
  withdrawn: "screenshot authorization was revoked before it was saved",
  rejected: "the image failed TradeAxis validation",
  limit: "the trade already had 8 screenshots",
  failed: "it could not be saved",
  expired: "it was not saved in time",
};

export interface CaptureRequest {
  login: string;
  server: string;
  deal: string;
  order: string | null;
  position: string | null;
  symbol: string;
  side: CaptureSide;
  timeframe: string | null;
  capturedAt: string;
  /** The image the connector holds; null with `unavailable`. */
  image: { sha256: string; size: number } | null;
  unavailable: UnavailableReason | null;
}

export interface StateReport {
  paused: boolean | null;
  captureStatus: CaptureStatus | null;
}

const TICKET = /^[0-9]{1,20}$/;
const SYMBOL = /^[A-Za-z0-9#][A-Za-z0-9._#+-]{0,31}$/;
const TIMEFRAME = /^(M[0-9]{1,2}|H[0-9]{1,2}|D1|W1|MN1)$/;
const SHA = /^[0-9a-f]{64}$/;

type Fail = { error: string };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One capture request, fully validated, or the first problem found. */
export function parseCaptureRequest(body: unknown, now = Date.now()): CaptureRequest | Fail {
  if (!isObject(body) || body.v !== 1) return { error: "Unsupported connector version. Update TradeAxis Connector." };
  const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : null);
  const login = str(body.login, /^[0-9]{1,20}$/);
  const server = typeof body.server === "string" && body.server.trim() && body.server.length <= 120 ? body.server : null;
  const deal = str(body.deal, TICKET);
  const symbol = str(body.symbol, SYMBOL);
  const side = CAPTURE_SIDES.find((s) => s === body.side) ?? null;
  if (!login || !server) return { error: "The MT5 account identity is missing." };
  if (!deal) return { error: "The deal ticket is invalid." };
  if (!symbol) return { error: "The symbol is invalid." };
  if (!side) return { error: "The screenshot side must be entry or exit." };
  const optional = (v: unknown, re: RegExp, what: string) => {
    if (v === null || v === undefined) return null;
    const ok = str(v, re);
    if (!ok) throw new Error(what);
    return ok;
  };
  let order: string | null, position: string | null, timeframe: string | null;
  try {
    order = optional(body.order, TICKET, "The order ticket is invalid.");
    position = optional(body.position, TICKET, "The position id is invalid.");
    timeframe = optional(body.timeframe, TIMEFRAME, "The chart timeframe is invalid.");
  } catch (error) {
    return { error: (error as Error).message };
  }
  const captured = typeof body.capturedAt === "string" ? Date.parse(body.capturedAt) : NaN;
  if (!Number.isFinite(captured)) return { error: "The capture time is invalid." };
  if (captured > now + CAPTURE.clockSkewMs) return { error: "The capture time is in the future. Correct the PC clock." };
  if (captured < now - CAPTURE.holdDays * 86_400_000) return { error: "The capture is too old to be saved." };
  const unavailable = body.unavailable === null || body.unavailable === undefined ? null : (UNAVAILABLE_REASONS.find((r) => r === body.unavailable) ?? "invalid");
  if (unavailable === "invalid") return { error: "The unavailable reason is unknown." };
  let image: CaptureRequest["image"] = null;
  if (body.image !== null && body.image !== undefined) {
    const i = body.image;
    if (!isObject(i) || !str(i.sha256, SHA)) return { error: "The image checksum is invalid." };
    if (!Number.isSafeInteger(i.size) || (i.size as number) < 1) return { error: "The image size is invalid." };
    if ((i.size as number) > CAPTURE.maxBytes) return { error: "The screenshot is larger than 3 MB." };
    image = { sha256: i.sha256 as string, size: i.size as number };
  }
  if ((image === null) === (unavailable === null)) return { error: "Send either an image or an unavailable reason." };
  return { login, server, deal, order, position, symbol, side, timeframe, capturedAt: new Date(captured).toISOString(), image, unavailable };
}

/** A connector state report: pause/resume and the screenshot component's status. */
export function parseStateReport(body: unknown): StateReport | Fail {
  if (!isObject(body) || body.v !== 1) return { error: "Unsupported connector version. Update TradeAxis Connector." };
  const paused = body.paused === null || body.paused === undefined ? null : typeof body.paused === "boolean" ? body.paused : "invalid";
  if (paused === "invalid") return { error: "The pause state is invalid." };
  const status = body.captureStatus === null || body.captureStatus === undefined ? null : (CAPTURE_STATUSES.find((s) => s === body.captureStatus) ?? "invalid");
  if (status === "invalid") return { error: "The screenshot status is unknown." };
  if (paused === null && status === null) return { error: "Nothing to report." };
  return { paused, captureStatus: status };
}

/** The effective switches the connector follows: capture only what the owner consented to, for this account. */
export interface CaptureSwitches {
  entry: boolean;
  exit: boolean;
}

export function captureSwitches(c: { captureEnabled: boolean; captureEntry: boolean; captureExit: boolean; captureConsentAt: Date | string | null } | null): CaptureSwitches {
  const on = Boolean(c && c.captureEnabled && c.captureConsentAt);
  return { entry: on && Boolean(c?.captureEntry), exit: on && Boolean(c?.captureExit) };
}

/**
 * The six states the owner sees for one capture. "Captured" exists only on the PC (the connector holds the image, no ticket yet); the server
 * maps its own lifecycle onto the other five. A capture that was not made is Unavailable with its reason; nothing is ever made up.
 */
export const CAPTURE_STAGES = ["captured", "pending_upload", "pending_publication", "published", "unavailable", "failed"] as const;
export type CaptureStage = (typeof CAPTURE_STAGES)[number];
export const CAPTURE_STAGE_LABEL: Record<CaptureStage, string> = {
  captured: "Captured",
  pending_upload: "Pending upload",
  pending_publication: "Pending publication",
  published: "Published",
  unavailable: "Unavailable",
  failed: "Failed",
};

/** Server lifecycle status -> owner-facing stage. */
export function captureStage(status: string): CaptureStage {
  switch (status) {
    case "authorized":
      return "pending_upload";
    case "received":
    case "publishing":
      return "pending_publication";
    case "published":
      return "published";
    case "unavailable":
      return "unavailable";
    default:
      // rejected, expired, withdrawn, limit, failed: no image was published, and the reason is kept on the row.
      return "failed";
  }
}

/**
 * P2J-R1 broker compatibility. TradeAxis cannot read a broker's rules, so automatic capture (an MT5 Expert Advisor) is offered only where it
 * is not known to be disallowed, and only after the owner confirms that the broker permits it on this account:
 * - MT5 only (the capture component is an MQL5 Expert Advisor);
 * - never on an Alpha Capital Group Free Trial: ACG states that EA access is not enabled on Free Trial accounts, and that every EA on an
 *   eligible account must be pre-approved (help.alphacapitalgroup.uk article 6934236; alphacapitalgroup.uk "Can you use an EA on a prop firm");
 * - never when MT5 itself reports that the broker disabled Expert Advisors for the account (ACCOUNT_TRADE_EXPERT = false), which the
 *   connector reports as `not_permitted`.
 * Synchronization, Live MT5 Data and manual screenshot upload never depend on this.
 */
export type CaptureEligibility = { ok: true } | { ok: false; code: "platform" | "acg_free_trial" | "broker_disabled"; reason: string };

const ACG = /alpha\s*capital/i;

export function captureEligibility(a: {
  platform: string;
  stage: string | null;
  firm: string | null;
  provider: string | null;
  company: string | null;
  componentStatus: string | null;
}): CaptureEligibility {
  if (a.platform !== "MT5") return { ok: false, code: "platform", reason: "Automatic screenshots need an MT5 account." };
  const acg = [a.firm, a.provider, a.company].some((v) => v !== null && ACG.test(v));
  if (acg && a.stage === "Free Trial") {
    return {
      ok: false, code: "acg_free_trial",
      reason: "Not available on this account: Alpha Capital Group does not enable Expert Advisors on Free Trial accounts. Use manual screenshot upload in the journal.",
    };
  }
  if (a.componentStatus === "not_permitted") {
    return {
      ok: false, code: "broker_disabled",
      reason: "Not available on this account: MT5 reports that the broker has disabled Expert Advisors for it. Use manual screenshot upload in the journal.",
    };
  }
  return { ok: true };
}
