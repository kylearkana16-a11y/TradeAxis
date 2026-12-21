import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { linkProblem } from "@/lib/auth";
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
  const query = request.nextUrl.searchParams;
  const code = query.get("code");
  const client = await serverAuthClient();
  const error = code ? (await client.auth.exchangeCodeForSession(code, { flowId: query.get("sb_flow_id") ?? undefined })).error : null;
  if (!code || error) {
    // Only a cause from Supabase's client is logged. The address holds the code and is open to anyone.
    console.error(`auth: ${kind} link refused (${error ? (error.code ?? error.status ?? error.name) : "no code"})`);
    redirect(`${kind === "recovery" ? "/forgot-password" : "/login"}?notice=${linkProblem(error?.code)}`);
  }
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    redirect("/login?notice=link");
  }
  redirect(kind === "recovery" ? "/reset-password" : "/");
}
