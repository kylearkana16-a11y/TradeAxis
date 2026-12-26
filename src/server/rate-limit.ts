import "server-only";
import { createHmac } from "node:crypto";
import { exhaust, withinLimit } from "@/server/connector-auth";
import { rateStore } from "@/server/db";
import { readServerEnv } from "@/server/env";

/**
 * P2K.4: limits shared by every server process, counted in PostgreSQL (`app.take_rate`: one atomic statement, no Redis).
 *
 * - A key is `<rule>:<keyed hash of the subject>`; no address, email or token is stored.
 * - `lease` (never carried into the next window): a process takes this many uses at once and hands them out from memory, so a connector that reports every second does not
 *   write every second. Leases count in full when taken, so all processes together never pass the limit; a process that stops loses the
 *   rest of its lease, which is why frequent rules have small leases and room above normal use.
 * - A refusal is remembered until its window ends: a flood that is already refused costs no database work.
 * - The database not answering never locks anyone out: the same limit then holds per process, as before P2K.4.
 */
interface Rule { limit: number; seconds: number; lease?: number }
const MINUTE = 60;
export const RULES = {
  // Sign-in. Refunded when it succeeds, so only failures add up. `...Email` counts one address from everywhere and is wide on purpose:
  // others' failed attempts must not easily keep the real user out, who can still use an emailed code (or, for codes, the emailed link).
  signInAddress: { limit: 60, seconds: 10 * MINUTE },
  signInPair: { limit: 10, seconds: 10 * MINUTE },
  signInEmail: { limit: 100, seconds: 60 * MINUTE },
  codeAddress: { limit: 60, seconds: 10 * MINUTE },
  codePair: { limit: 10, seconds: 10 * MINUTE },
  codeEmail: { limit: 30, seconds: 60 * MINUTE },
  messageAddress: { limit: 20, seconds: 60 * MINUTE },
  messageEmail: { limit: 10, seconds: 60 * MINUTE },
  linkAddress: { limit: 30, seconds: 10 * MINUTE },
  password: { limit: 10, seconds: 10 * MINUTE },
  // Bot checks sent to Cloudflare (P2K.6). Above the limits of the forms, which count after it.
  botAddress: { limit: 120, seconds: 10 * MINUTE },
  // Registration (P2K.5), each message sent again included. One address gets at most one message a minute, whatever asked for it.
  registerAddress: { limit: 5, seconds: 60 * MINUTE },
  registerEmail: { limit: 3, seconds: 60 * MINUTE },
  messageCooldown: { limit: 1, seconds: MINUTE },
  // Account settings of a signed-in user.
  profile: { limit: 60, seconds: 10 * MINUTE },
  export: { limit: 5, seconds: 60 * MINUTE },
  // Connector, per address.
  connect: { limit: 10, seconds: 10 * MINUTE },
  pair: { limit: 10, seconds: 10 * MINUTE },
  claim: { limit: 300, seconds: 10 * MINUTE, lease: 20 },
  denied: { limit: 30, seconds: 10 * MINUTE },
  seen: { limit: 1_000, seconds: 10 * MINUTE, lease: 10 },
  // Connector, per device. `live` is well above its limit per process (150): a message stream may move between processes.
  sync: { limit: 120, seconds: MINUTE, lease: 5 },
  live: { limit: 600, seconds: MINUTE, lease: 20 },
  capture: { limit: 60, seconds: MINUTE, lease: 5 },
  // Signed-in user.
  authorize: { limit: 30, seconds: 10 * MINUTE },
  reserve: { limit: 240, seconds: 10 * MINUTE },
  upload: { limit: 240, seconds: 10 * MINUTE },
  address: { limit: 1_000, seconds: 10 * MINUTE, lease: 20 },
  import: { limit: 120, seconds: 10 * MINUTE },
  exchange: { limit: 20, seconds: 10 * MINUTE },
  records: { limit: 120, seconds: MINUTE, lease: 10 },
  stream: { limit: 60, seconds: MINUTE },
  // A full page load reads every record; one account's live view is read at each of its synchronizations, per open tab.
  page: { limit: 180, seconds: MINUTE, lease: 10 },
  account: { limit: 600, seconds: MINUTE, lease: 20 },
} as const satisfies Record<string, Rule>;
export type RuleName = keyof typeof RULES;

/** The configured rule: TRADEAXIS_RATE_LIMITS may hold other limits by name, as JSON ({"reserve": 100}). Anything invalid is ignored. */
export function ruleOf(name: RuleName): Rule {
  const rule: Rule = RULES[name];
  const raw = process.env.TRADEAXIS_RATE_LIMITS;
  if (!raw) return rule;
  try {
    const limit: unknown = (JSON.parse(raw) as Record<string, unknown> | null)?.[name];
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 1_000_000) return rule;
    return { ...rule, limit, ...(rule.lease && { lease: Math.max(1, Math.min(rule.lease, Math.floor(limit / 5))) }) };
  } catch {
    return rule;
  }
}

export type Verdict = { ok: true } | { ok: false; retryAfter: number };
const OK: Verdict = { ok: true };

interface State {
  leases: Map<string, { left: number; until: number }>;
  refused: Map<string, number>;
  asking: Map<string, Promise<void>>;
  /** The store is not asked before this time after it failed. */
  downUntil: number;
}
// On `globalThis`: route handlers and server actions are separate bundles of one process.
const shared = globalThis as { tradeAxisRates?: State };
const state = () => (shared.tradeAxisRates ??= { leases: new Map(), refused: new Map(), asking: new Map(), downUntil: 0 });
const MAX_ENTRIES = 20_000;
const STORE_MS = 3_000;
const DOWN_MS = 5_000;

function keep<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  if (map.size >= MAX_ENTRIES) map.delete(map.keys().next().value!);
  map.set(key, value);
}

/** The database address holds a secret every process of this app shares; the hashes cannot be reversed by trying every address. */
const secret = () => createHmac("sha256", "tradeaxis-rate-keys").update(readServerEnv().databaseUrl).digest();
export const rateKey = (name: string, subject: string) => `${name}:${createHmac("sha256", secret()).update(subject).digest("hex").slice(0, 40)}`;

function failed(error: unknown) {
  const s = state();
  if (s.downUntil < Date.now()) console.error(`rate limits: store unavailable (${(error as { code?: string })?.code ?? (error as Error)?.name ?? "unknown"}); counting per process`);
  s.downUntil = Date.now() + DOWN_MS;
}
export async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), STORE_MS)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** One use of each rule, in order; the first one used up refuses. Rules with a lease are taken alone. */
export async function takeRates(uses: readonly (readonly [RuleName, string])[]): Promise<Verdict> {
  const s = state();
  const local = (): Verdict => {
    for (const [name, subject] of uses) {
      const rule = ruleOf(name);
      if (!withinLimit(`shared:${name}:${subject}`, rule.limit, rule.seconds * 1000)) return { ok: false, retryAfter: rule.seconds };
    }
    return OK;
  };
  if (s.downUntil > Date.now()) return local();
  let keys: string[];
  try {
    keys = uses.map(([name, subject]) => rateKey(name, subject));
  } catch (error) {
    failed(error);
    return local();
  }
  const rules = uses.map(([name]) => ruleOf(name));
  const lease = uses.length === 1 ? (rules[0].lease ?? 1) : 1;
  for (;;) {
    const now = Date.now();
    for (const key of keys) {
      const until = s.refused.get(key);
      if (until === undefined) continue;
      if (until > now) return { ok: false, retryAfter: Math.ceil((until - now) / 1000) };
      s.refused.delete(key);
    }
    if (lease > 1) {
      const held = s.leases.get(keys[0]);
      if (held && held.until > now && held.left > 0) {
        held.left--;
        return OK;
      }
      // Requests of one key that arrive together wait for one lease instead of taking one each.
      const other = s.asking.get(keys[0]);
      if (other) {
        await other;
        if (s.downUntil > Date.now()) return local();
        continue;
      }
    }
    let settle = () => {};
    if (lease > 1) s.asking.set(keys[0], new Promise<void>((resolve) => (settle = resolve)));
    try {
      const answer = await withTimeout(rateStore.take(keys, rules.map((r) => r.limit), rules.map((r) => r.seconds), lease));
      if (answer.granted < 1) {
        keep(s.refused, keys[answer.refused - 1] ?? keys[0], Date.now() + answer.endsIn * 1000);
        return { ok: false, retryAfter: answer.endsIn };
      }
      if (lease > 1) keep(s.leases, keys[0], { left: answer.granted - 1, until: now + answer.endsIn * 1000 });
      return OK;
    } catch (error) {
      failed(error);
      return local();
    } finally {
      if (lease > 1) s.asking.delete(keys[0]);
      settle();
    }
  }
}
export const takeRate = (name: RuleName, subject: string) => takeRates([[name, subject]]);

/** Gives one use of each rule back. Failing to is harmless: the use expires with its window. */
export async function refundRates(uses: readonly (readonly [RuleName, string])[]): Promise<void> {
  if (state().downUntil > Date.now()) return;
  await withTimeout(rateStore.refund(uses.map(([name, subject]) => rateKey(name, subject)))).catch(failed);
}

/**
 * A refused device token counts against its address for every process. Once the address used up its refusals, this process turns unknown
 * tokens from it away before the database is asked (`tokenBlocked`); tokens the database accepted go on.
 */
export async function noteDenied(client: string): Promise<Verdict> {
  const verdict = await takeRate("denied", client);
  if (!verdict.ok) exhaust(`denied:${client}`, Date.now() + verdict.retryAfter * 1000);
  return verdict;
}

/**
 * Takes one of `places` that all processes share, or returns null when they are taken. A process that stops in the middle loses its place
 * after `seconds`. Without the store only the caller's own per-process limit applies.
 */
export async function takePlace(kind: "upload" | "import" | "stream", subject: string, places: number, seconds: number): Promise<(() => Promise<void>) | null> {
  if (state().downUntil > Date.now()) return async () => {};
  try {
    const key = rateKey(kind, subject);
    const token = await withTimeout(rateStore.takeSlot(key, places, seconds));
    return token ? () => withTimeout(rateStore.releaseSlot(key, token)).catch(failed) : null;
  } catch (error) {
    failed(error);
    return async () => {};
  }
}

/** Runs `work` in one of the places, or returns null when they are taken. */
export async function withSlot<T>(kind: "upload" | "import", subject: string, places: number, seconds: number, work: () => Promise<T>): Promise<{ done: T } | null> {
  const release = await takePlace(kind, subject, places, seconds);
  if (!release) return null;
  try {
    return { done: await work() };
  } finally {
    await release();
  }
}
