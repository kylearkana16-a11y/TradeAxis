import "server-only";
import { headers } from "next/headers";
import { PERSONAL } from "@/lib/mode";
import { BOT_FIELD, type BotAction } from "@/lib/turnstile";
import { waitText } from "@/lib/usage";
import { clientOf, UNKNOWN_CLIENT } from "./connector-route";
import { readServerEnv } from "./env";
import { takeRate } from "./rate-limit";

/**
 * P2K.6: Cloudflare Turnstile on registration, sign-in and recovery. Built and tested, not switched on: without both keys nothing is asked
 * for or sent. It comes in front of the limits of P2K.4, which stay. When Cloudflare does not answer, the form is refused, never let through.
 */
const VERIFY_MS = 5_000;
/** Cloudflare's published test keys answer without the page's own action and host. */
const TEST_KEY = /^[1-3]x0{8}/;

export const botSiteKey = () => (PERSONAL ? readServerEnv().turnstile?.siteKey : undefined);

/** Null when a person sent the form, else what to tell the visitor. The same whether or not the address has an account. */
export async function refusedAsBot(form: FormData, action: BotAction): Promise<string | null> {
  const { turnstile, appUrl } = readServerEnv();
  if (!turnstile) return null;
  const token = form.get(BOT_FIELD);
  if (typeof token !== "string" || !token || token.length > 2048) return "Complete the verification, then try again.";
  const client = clientOf(await headers());
  const verdict = client === UNKNOWN_CLIENT ? null : await takeRate("botAddress", client);
  if (verdict && !verdict.ok) return `Too many attempts. ${waitText(verdict.retryAfter)}, then try again.`;
  try {
    const response = await fetch(turnstile.verifyUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: turnstile.secretKey, response: token }),
      signal: AbortSignal.timeout(VERIFY_MS),
      redirect: "error",
      cache: "no-store",
    });
    const answer = (await response.json()) as { success?: unknown; action?: unknown; hostname?: unknown; "error-codes"?: unknown } | null;
    const own = TEST_KEY.test(turnstile.secretKey) || (answer?.action === action && answer.hostname === new URL(appUrl).hostname);
    if (answer?.success === true && own) return null;
    const codes = (Array.isArray(answer?.["error-codes"]) ? answer["error-codes"] : []).filter((c): c is string => typeof c === "string" && /^[a-z-]{1,40}$/.test(c));
    // Neither the token nor the address is logged.
    console.error(`bot check: ${action} refused (${answer?.success === true ? "other page" : codes.join(", ") || "no reason"})`);
    if (codes.includes("timeout-or-duplicate")) return "The verification expired. Wait for the new one, then try again.";
    if (codes.some((c) => /secret|internal/.test(c)) || response.status >= 500) return UNAVAILABLE;
    return "The verification was not accepted. Try again.";
  } catch (error) {
    console.error(`bot check: ${action} not answered (${(error as Error)?.name ?? "unknown"})`);
    return UNAVAILABLE;
  }
}
const UNAVAILABLE = "The verification is unavailable right now. Try again in a moment.";
