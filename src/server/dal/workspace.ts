import "server-only";
import { type VerifiedClaims, withUser } from "@/server/db";

const PROFILE = {
  name: true,
  displayName: true,
  bio: true,
  country: true,
  style: true,
  timezone: true,
  // P2H: the private photo, shown only once validated.
  photoFile: { select: { id: true, status: true } },
} as const;
const WORKSPACE = { id: true, name: true, baseCurrency: true, reportingTimezone: true } as const;

/**
 * The user's profile and personal workspace. The first call creates both, without any record in them. It can repeat and run twice at
 * once: the lock lets the second call find what the first one created.
 */
export function openWorkspace(viewer: VerifiedClaims) {
  return withUser(viewer, async (db) => {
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
  });
}
