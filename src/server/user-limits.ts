import "server-only";
import { waitText } from "@/lib/usage";
import { RecordError } from "@/server/dal/core";
import { type RuleName, takeRate } from "@/server/rate-limit";

/** One use of a signed-in user's own limit. The refusal says how long to wait; nobody else's use counts here. */
export async function limitUser(viewer: { sub: string }, rule: RuleName, nothing = "Nothing was changed."): Promise<void> {
  const verdict = await takeRate(rule, viewer.sub);
  if (!verdict.ok) throw new RecordError("limited", `Too many requests in a short time. ${waitText(verdict.retryAfter)}, then try again. ${nothing}`, verdict.retryAfter);
}
