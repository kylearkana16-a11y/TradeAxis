import "server-only";
import { type VerifiedClaims, withUser } from "@/server/db";
import type { Db } from "./core";
import { consentsOf } from "./identity";

const PROFILE = {
  name: true,
  displayName: true,
  bio: true,
  country: true,
  style: true,
  timezone: true,
  firstName: true,
  lastName: true,
  username: true,
  onboarding: true,
  guideHidden: true,
  guideDone: true,
  // P2H: the private photo, shown only once validated.
  photoFile: { select: { id: true, status: true } },
} as const;
/** P2K.5: when this process last noted a session as in use. The database writes at most every ten minutes as well. */
const noted = new Map<string, number>();
const NOTE_MS = 10 * 60_000;

const WORKSPACE = { id: true, name: true, baseCurrency: true, reportingTimezone: true } as const;

/**
 * The user's profile and personal workspace. The first call creates both, without any record in them. It can repeat and run twice at
 * once: the lock lets the second call find what the first one created.
 */
export function openWorkspace(viewer: VerifiedClaims, device = "") {
  const { sessionId } = viewer;
  const note = sessionId && (noted.get(sessionId) ?? 0) < Date.now() - NOTE_MS;
  return withUser(viewer, async (db) => {
    const opened = await open(db, viewer);
    if (note) {
      await db.$executeRaw`SELECT app.touch_session(${sessionId}::uuid, ${device})`;
      if (noted.size >= 10_000) noted.clear();
      noted.set(sessionId, Date.now());
    }
    return { ...opened, consents: await consentsOf(db, viewer.sub) };
  });
}

async function open(db: Db, viewer: VerifiedClaims) {
  const find = async () => {
    const profile = await db.userProfile.findUnique({ where: { id: viewer.sub }, select: PROFILE });
    const workspace = await db.workspace.findFirst({
      where: { ownerId: viewer.sub, isTest: false },
      orderBy: { createdAt: "asc" },
      select: WORKSPACE,
    });
    return profile && workspace && { profile, workspace };
  };
  const known = await find();
  if (known) return known;
  await db.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${viewer.sub}, 0))`;
  const created = await find();
  if (created) return created;
  await db.userProfile.createMany({ data: [{ id: viewer.sub }], skipDuplicates: true });
  if (!(await db.workspace.count({ where: { ownerId: viewer.sub, isTest: false } }))) {
    // Currency and time zone take the database's defaults, USD and Asia/Manila.
    await db.workspace.create({ data: { ownerId: viewer.sub, name: "My Workspace" } });
  }
  return (await find())!;
}
