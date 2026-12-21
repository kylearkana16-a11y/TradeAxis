import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { PERSONAL } from "@/lib/mode";
import { serverAuthClient } from "@/server/auth-client";
import { verifiedViewer } from "@/server/session";

/**
 * Where the links in emails arrive, after Supabase has checked and used up their token. The code in the address works once, and only in
 * the browser that asked for the message. The destinations are fixed, so a crafted link cannot send the owner elsewhere.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!PERSONAL || !["callback", "recovery"].includes(kind)) notFound();
  const code = request.nextUrl.searchParams.get("code");
  const client = await serverAuthClient();
  const failed = !code || (await client.auth.exchangeCodeForSession(code)).error;
  if (failed) redirect(kind === "recovery" ? "/forgot-password?notice=link" : "/login?notice=link");
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    redirect("/login?notice=link");
  }
  redirect(kind === "recovery" ? "/reset-password" : "/");
}
