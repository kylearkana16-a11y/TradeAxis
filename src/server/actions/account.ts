"use server";

import { CONSENT_DOCUMENTS, type ConsentDocument } from "@/lib/consent";
import { PERSONAL } from "@/lib/mode";
import { isGuideMark, type ProfileInput } from "@/lib/onboarding";
import { RecordError } from "@/server/dal/core";
import { disconnectAll } from "@/server/dal/connector";
import * as identity from "@/server/dal/identity";
import * as profiles from "@/server/dal/profile";
import { requireUser } from "@/server/session";
import { limitUser } from "@/server/user-limits";
import { describeFailure, type Result } from "./results";

/** P2K.5: the signed-in user's profile, consents, sessions and guide. Who that is comes from the verified session alone. */
async function run<T>(name: string, work: (viewer: Awaited<ReturnType<typeof requireUser>>) => Promise<T>): Promise<Result<T>> {
  if (!PERSONAL) return { ok: false, code: "unavailable", error: "Saving needs a private workspace." };
  const viewer = await requireUser();
  try {
    await limitUser(viewer, "profile");
    return { ok: true, data: await work(viewer) };
  } catch (error) {
    return describeFailure(name, error);
  }
}

const record = (raw: unknown) => (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
const textOf = (raw: Record<string, unknown>, key: string) => (typeof raw[key] === "string" ? raw[key].slice(0, 2_000) : "");
function profileOf(raw: unknown): ProfileInput {
  const r = record(raw);
  return {
    firstName: textOf(r, "firstName"), lastName: textOf(r, "lastName"), username: textOf(r, "username"), displayName: textOf(r, "displayName"),
    country: textOf(r, "country"), style: textOf(r, "style"), timezone: textOf(r, "timezone"), bio: textOf(r, "bio"),
  };
}

export async function saveProfileAction(input: unknown) {
  return run("save profile", (viewer) => profiles.saveProfile(viewer, profileOf(input)));
}

/** `null` skips the window: nothing is saved except that it was answered. */
export async function finishOnboardingAction(input: unknown) {
  return run("finish onboarding", (viewer) => {
    const r = record(input);
    return profiles.finishOnboarding(viewer, input === null ? null : { profile: profileOf(r.profile), currency: textOf(r, "currency"), heardFrom: textOf(r, "heardFrom") });
  });
}

export async function setGuideAction(change: unknown) {
  return run("save guide", (viewer) => {
    const { hidden, done } = record(change);
    return profiles.setGuide(viewer, { ...(typeof hidden === "boolean" && { hidden }), ...(isGuideMark(done) && { done }) });
  });
}

export async function saveConsentsAction(answers: unknown) {
  return run("save consent", async (viewer) => {
    const r = record(answers);
    const given: Partial<Record<ConsentDocument, boolean>> = {};
    for (const document of CONSENT_DOCUMENTS) if (typeof r[document] === "boolean") given[document] = r[document];
    // Withdrawing the MT5 consent stops every connector first, so nothing arrives after the answer is saved.
    if (given.mt5_sync === false) await disconnectAll(viewer);
    return identity.saveConsents(viewer, given);
  });
}

export async function listSessionsAction() {
  return run("list sessions", (viewer) => identity.listSessions(viewer));
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Ends one other session, or with null every other one. The current one ends with Log out. */
export async function endSessionAction(id: unknown) {
  return run("end session", async (viewer) => {
    if (id !== null && (typeof id !== "string" || !UUID.test(id) || id === viewer.sessionId)) throw new RecordError("invalid", "This session no longer exists.");
    await identity.endSessions(viewer, id, viewer.sessionId ?? null);
    return identity.listSessions(viewer);
  });
}
