import "server-only";

/**
 * P2K.2: how much work of one kind runs at the same time in this server process, so one account or connector cannot take every database
 * connection or the whole processor. Limits across several server processes are a separate, later step.
 */

// On `globalThis`: route handlers and server actions are separate bundles of one process and must share the counts.
const shared = globalThis as { tradeAxisBusy?: Map<string, number>; tradeAxisQueues?: Map<string, (() => void)[]> };
const busy = () => (shared.tradeAxisBusy ??= new Map());
const queues = () => (shared.tradeAxisQueues ??= new Map());

/** Takes one of `max` places of `key`, or null when all are taken. Call the result once the work is over. */
export function enter(key: string, max: number): (() => void) | null {
  const counts = busy();
  const now = counts.get(key) ?? 0;
  if (now >= max) return null;
  counts.set(key, now + 1);
  let left = false;
  return () => {
    if (left) return;
    left = true;
    const rest = (counts.get(key) ?? 1) - 1;
    if (rest > 0) counts.set(key, rest);
    else counts.delete(key);
    queues().get(key)?.shift()?.();
  };
}

/** Like `enter`, but waits its turn: at most `waiting` others wait, each at most `waitMs`. */
export async function enterInTurn(key: string, max: number, waiting: number, waitMs: number): Promise<(() => void) | null> {
  const until = Date.now() + waitMs;
  for (;;) {
    const leave = enter(key, max);
    if (leave) return leave;
    const queue = queues().get(key) ?? [];
    const rest = until - Date.now();
    if (queue.length >= waiting || rest <= 0) return null;
    queues().set(key, queue);
    await new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const at = queue.indexOf(wake);
        if (at >= 0) queue.splice(at, 1);
        resolve();
      }, rest);
      queue.push(wake);
    });
    if (!queue.length) queues().delete(key);
  }
}
