import { redirect } from "next/navigation";
import { PERSONAL } from "@/lib/mode";
import { serverAuthClient } from "@/server/auth-client";
import { SessionEnded, withUser } from "@/server/db";
import { verifiedViewer } from "@/server/session";

/** P2K.5: a session ended elsewhere arrives here; its cookies go. Only then: another site must not be able to sign anyone out with a link. */
export async function GET() {
  if (!PERSONAL) redirect("/");
  const client = await serverAuthClient();
  const viewer = await verifiedViewer(client);
  const ended = viewer && (await withUser(viewer, async () => false).catch((error: unknown) => error instanceof SessionEnded));
  if (viewer && !ended) redirect("/");
  await client.auth.signOut({ scope: "local" });
  redirect("/login?notice=ended");
}
