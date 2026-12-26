import "server-only";
import type { ProfileInput } from "@/lib/onboarding";
import { parseProfile, HEARD_FROM, type GuideMark } from "@/lib/onboarding";
import type { VerifiedClaims } from "@/server/db";
import { setReportingCurrency } from "./currency";
import { audit, inWorkspace, isUniqueViolation, RecordError } from "./core";

/** P2K.5: the signed-in user's own profile. The row is found by the verified user id, never by input. */

const FIELDS = { firstName: true, lastName: true, username: true, displayName: true, country: true, style: true, timezone: true, bio: true, name: true } as const;

/** The name the app shows: first and last name, or the one saved before those existed. */
const shownName = (first: string, last: string, before: string) => `${first} ${last}`.trim() || before;

export async function saveProfile(viewer: VerifiedClaims, input: ProfileInput) {
  const parsed = parseProfile(input);
  if ("error" in parsed) throw new RecordError("invalid", parsed.error);
  const { value } = parsed;
  try {
    return await inWorkspace(viewer, async (db, workspaceId) => {
      const before = await db.userProfile.findUniqueOrThrow({ where: { id: viewer.sub }, select: FIELDS });
      const next = { ...value, username: value.username || null, name: shownName(value.firstName, value.lastName, before.name) };
      const fields = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== before[k]);
      if (fields.length) {
        await db.userProfile.update({ where: { id: viewer.sub }, data: next });
        // The names of the changed fields only: no personal detail is copied into the history.
        await audit(db, viewer, workspaceId, "profile.updated", "user_profile", viewer.sub, { fields });
      }
      return { ...next, username: value.username };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new RecordError("duplicate", "This username is taken. Choose another one.");
    throw error;
  }
}

export interface OnboardingInput { profile: ProfileInput; currency: string; heardFrom: string }

/** Saves the answers of the welcome window. Every field may be empty; an empty one changes nothing it would erase. */
export async function finishOnboarding(viewer: VerifiedClaims, input: OnboardingInput | null) {
  let saved: Awaited<ReturnType<typeof saveProfile>> | null = null;
  if (input) {
    if (input.heardFrom && !HEARD_FROM.some((h) => h.value === input.heardFrom)) throw new RecordError("invalid", "Choose an answer from the list.");
    saved = await saveProfile(viewer, input.profile);
    if (input.currency) await setReportingCurrency(viewer, input.currency);
  }
  await inWorkspace(viewer, (db) => db.userProfile.update({ where: { id: viewer.sub }, data: { onboarding: "done", ...(input?.heardFrom && { heardFrom: input.heardFrom }) } }));
  return saved;
}

export function setGuide(viewer: VerifiedClaims, change: { hidden?: boolean; done?: GuideMark }) {
  return inWorkspace(viewer, async (db) => {
    const { hidden, done } = change;
    const row = await db.userProfile.findUniqueOrThrow({ where: { id: viewer.sub }, select: { guideDone: true } });
    const guideDone = done && !row.guideDone.includes(done) ? [...row.guideDone, done] : row.guideDone;
    await db.userProfile.update({ where: { id: viewer.sub }, data: { guideDone, ...(hidden !== undefined && { guideHidden: hidden }) } });
    return { guideDone };
  });
}
