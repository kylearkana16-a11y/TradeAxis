import { notFound, redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { emailedLink, linkProblem } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";
import { serverAuthClient } from "@/server/auth-client";
import { clientKey, UNKNOWN_CLIENT } from "@/server/connector-route";
import { takeRate } from "@/server/rate-limit";
import { verifiedViewer } from "@/server/session";

/**
 * Where the links in emails arrive. Supabase's own links bring a code that works once, and only in the browser that asked. TradeAxis's
 * emails bring the one-time token itself, which works in any browser that reaches this server: mail often opens in another one.
 * The destinations are fixed, so a crafted link cannot send the owner elsewhere.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!PERSONAL || !["callback", "recovery"].includes(kind)) notFound();
  const sender = clientKey(request);
  const verdict = sender === UNKNOWN_CLIENT ? null : await takeRate("linkAddress", sender);
  if (verdict && !verdict.ok) {
    return new Response("Too many attempts. Wait a few minutes, then open the link again.", { status: 429, headers: { "retry-after": String(verdict.retryAfter), "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" } });
  }
  const code = request.nextUrl.searchParams.get("code");
  // P2K.5: opening a link uses nothing up. The page it leads to has the button that does.
  const link = kind === "recovery" ? emailedLink("recovery", request.nextUrl.searchParams.get("token_hash")) : null;
  if (link) redirect(`/auth/confirm?type=recovery&token_hash=${link.token}`);
  const client = await serverAuthClient();
  const error = code ? (await client.auth.exchangeCodeForSession(code)).error : null;
  if (!code || error) {
    // Only a cause from Supabase's client is logged. The address holds the secret and is open to anyone.
    console.error(`auth: ${kind} link refused (${error ? (error.code ?? error.status ?? error.name) : "no code"})`);
    redirect(`${kind === "recovery" ? "/forgot-password" : "/login"}?notice=${linkProblem(error?.code)}`);
  }
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    redirect("/login?notice=link");
  }
  redirect(kind === "recovery" ? "/reset-password" : "/");
}
