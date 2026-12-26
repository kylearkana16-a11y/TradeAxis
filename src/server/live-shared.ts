import "server-only";
import { randomUUID } from "node:crypto";
import type { LivePicture } from "@/lib/connector/live";
import { liveStore, type VerifiedClaims } from "@/server/db";
import * as hub from "@/server/live-hub";
import { withTimeout } from "@/server/rate-limit";

/**
 * P2K.7: one live picture for every server process, through PostgreSQL (`app.live_*`, unlogged tables, one overwritten row per account).
 * Why not Supabase Realtime: docs/backend/mt5-integration.md, "P2K.7".
 *
 * - The process that receives a message shows it to its own pages at once. It writes the message for the others when it changed and
 *   another process has a page of that workspace open, otherwise every `PUT_MS` only.
 * - A process with open pages asks once for all of them: every `POLL_MS` while another process may be receiving something, else every
 *   `REST_MS`. No page open, no question.
 * - Every write proves the device again and every question proves each page's session again, so an ended connection or session stops
 *   everywhere within seconds.
 * - The database not answering ends nothing: this process goes on with what it receives itself, asks less and less often, and pages
 *   elsewhere show their figures as stale by age.
 */
export const PUT_MS = 4_500;
export const POLL_MS = 1_000;
export const REST_MS = 5_000;
const MAX_WAIT_MS = 30_000;
const PAGES_PER_CALL = 500;
const DOWN_MS = 5_000;

interface Page { workspaceId: string; viewer: VerifiedClaims; end: () => void }
interface State { server: string; pages: Set<Page>; polling: Promise<void> | null; timer?: ReturnType<typeof setTimeout>; failures: number; lastPoll: number; downUntil: number }
const shared = globalThis as { tradeAxisLiveShared?: State };
export const newState = (): State => ({ server: randomUUID(), pages: new Set(), polling: null, failures: 0, lastPoll: 0, downUntil: 0 });
const state = () => (shared.tradeAxisLiveShared ??= newState());

function failed(error: unknown) {
  const s = state();
  if (s.downUntil < Date.now()) console.error(`live figures: shared store unavailable (${(error as { code?: string })?.code ?? (error as Error)?.name ?? "unknown"}); this process goes on alone`);
  s.downUntil = Date.now() + DOWN_MS;
}
/** Null when the store is or was just unreachable. */
async function ask<T>(work: () => Promise<T>): Promise<T | null> {
  if (state().downUntil > Date.now()) return null;
  try {
    return await withTimeout(work());
  } catch (error) {
    failed(error);
    return null;
  }
}

/* ---------------- receiving side ---------------- */

/** Hands a picture to the other processes. "alone": the store did not answer. */
export async function put(tokenHash: string, expected: string | null, picture: Omit<LivePicture, "changedAt">, workspaceId: string, sentAt: number) {
  const answer = await ask(() => liveStore.put(tokenHash, expected, state().server, { ...picture, changedAt: picture.receivedAt }, new Date(sentAt)));
  if (!answer) return { outcome: "alone" as const, watched: false, elsewhere: false };
  if (answer.outcome === "stored" && answer.saved) hub.noteShared(workspaceId, picture.accountId, sentAt, answer.saved, answer.known_digits);
  return answer;
}

export async function pause(tokenHash: string, workspaceId: string, accountId: string, paused: boolean) {
  await ask(() => liveStore.pause(tokenHash, paused));
  hub.setPicturePaused(workspaceId, accountId, paused);
}

/** Saved records or screenshots changed: every open page of the workspace, on any process, reloads them once. */
export async function announce(workspaceId: string, what: "records" | "captures") {
  hub.announce(workspaceId, what, (await ask(() => liveStore.bump(workspaceId, what))) ?? undefined);
}

/** After the commit of anything that can end or change a connection: every process checks the workspace's devices again. */
export async function forgetDevices(workspaceId: string) {
  hub.forgetDevices(workspaceId);
  await ask(() => liveStore.bump(workspaceId, "connections"));
}

/* ---------------- pages ---------------- */

/** Announces an open page and waits (briefly) for what the other processes know. `end` is called when its session is over. */
export async function openPage(workspaceId: string, viewer: VerifiedClaims, end: () => void): Promise<() => void> {
  const s = state();
  const page: Page = { workspaceId, viewer, end };
  s.pages.add(page);
  // A question already under way does not know this page yet.
  await s.polling;
  if (s.pages.has(page)) await poll();
  return () => {
    if (!s.pages.delete(page)) return;
    if (![...s.pages].some((p) => p.workspaceId === workspaceId)) void ask(() => liveStore.unwatch(s.server, workspaceId));
    if (!s.pages.size) clearTimeout(s.timer);
  };
}

/** One question for all pages of this process; simultaneous callers share it. */
export function poll(): Promise<void> {
  const s = state();
  return (s.polling ??= run(s).finally(() => {
    s.polling = null;
    schedule(s);
  }));
}
async function run(s: State) {
  const pages = [...s.pages];
  if (!pages.length || s.downUntil > Date.now()) return;
  s.lastPoll = Date.now();
  // Tabs of one session count once.
  const distinct = new Map<string, { ask: { workspaceId: string; sub: string; sessionId?: string }; pages: Page[] }>();
  for (const p of pages) {
    const key = `${p.workspaceId} ${p.viewer.sub} ${p.viewer.sessionId ?? ""}`;
    const known = distinct.get(key);
    if (known) known.pages.push(p);
    else distinct.set(key, { ask: { workspaceId: p.workspaceId, sub: p.viewer.sub, sessionId: p.viewer.sessionId }, pages: [p] });
  }
  const all = [...distinct.values()];
  try {
    for (let i = 0; i < all.length; i += PAGES_PER_CALL) {
      const part = all.slice(i, i + PAGES_PER_CALL);
      const answer = await withTimeout(liveStore.poll(s.server, part.map((x) => x.ask), hub.knownVersions(new Set(part.map((x) => x.ask.workspaceId)))));
      for (const n of answer.ended) for (const p of part[n - 1].pages) p.end();
      for (const [workspaceId, room] of Object.entries(answer.rooms)) {
        hub.applyShared(workspaceId, {
          records: `s${room.records}`, captures: `s${room.captures}`, connections: String(room.connections),
          pictures: room.pictures.map((x) => ({ accountId: x.a, version: String(x.v), sentAt: x.s, ageMs: x.age, digits: x.d, picture: x.p as LivePicture | null })),
        });
      }
    }
    s.failures = 0;
  } catch (error) {
    failed(error);
    s.failures++;
  }
}
function schedule(s: State) {
  clearTimeout(s.timer);
  if (!s.pages.size) return;
  const busy = [...new Set([...s.pages].map((p) => p.workspaceId))].some((id) => hub.fedElsewhere(id));
  // Exponential backoff while the store fails, never in step with other processes.
  const wait = s.failures ? Math.min(MAX_WAIT_MS, DOWN_MS * 2 ** (s.failures - 1)) * (0.75 + Math.random() / 2) : busy ? POLL_MS : REST_MS;
  s.timer = setTimeout(() => void poll(), Math.max(50, wait - (s.failures ? 0 : Date.now() - s.lastPoll)));
  s.timer.unref?.();
}
