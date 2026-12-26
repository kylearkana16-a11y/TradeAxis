import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, DATA_POLICY } from "@/lib/security-headers";
import { isConnectorPath, isPublicPath, safeReturn } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";
import { authClient } from "@/server/auth-client";
import { readServerEnv } from "@/server/env";
import { fromOtherSite, fromOwnPage } from "@/server/origin";
import { verifiedViewer } from "@/server/session";

/** Sign-in and recovery forms are a few hundred bytes. Only a signed-in user may send more (reports and files). */
const VISITOR_BODY = 64_000;

const POLICY = "content-security-policy";
const development = process.env.NODE_ENV === "development";

const refused = (status: number) => new NextResponse(null, { status, headers: { "cache-control": "no-store", [POLICY]: DATA_POLICY } });

/**
 * Refreshes the session and turns visitors away. Never the only check: pages and data functions call `requireUser`. P2K.6: also sets the
 * Content Security Policy of every answer and refuses requests that another site sent.
 */
export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (!PERSONAL) return NextResponse.next({ headers: { [POLICY]: contentSecurityPolicy({ development }) } });
  // Connector requests carry no session; their routes check the device token or pairing code themselves.
  if (isConnectorPath(path)) return NextResponse.next({ headers: { [POLICY]: DATA_POLICY } });
  const data = path.startsWith("/api/");
  if (!["GET", "HEAD"].includes(request.method) ? !fromOwnPage(request) : data && fromOtherSite(request)) return refused(403);

  const { appUrl, supabaseUrl, turnstile } = readServerEnv();
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const policy = data
    ? DATA_POLICY
    : contentSecurityPolicy({ nonce, storage: supabaseUrl, https: appUrl.startsWith("https:"), turnstile: turnstile !== null && isPublicPath(path), development });
  // Next.js takes the nonce for its own scripts from the policy of the request. Values a visitor sent are replaced.
  const go = () => {
    const headers = new Headers(request.headers);
    headers.set(POLICY, policy);
    headers.set("x-nonce", nonce);
    return NextResponse.next({ request: { headers }, headers: { [POLICY]: policy } });
  };
  let response = go();
  const client = authClient({
    getAll: () => request.cookies.getAll(),
    setAll(list, headers) {
      for (const { name, value } of list) request.cookies.set(name, value);
      response = go();
      for (const { name, value, options } of list) response.cookies.set(name, value, options);
      for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
    },
  });
  if (await verifiedViewer(client)) return response;
  if (isPublicPath(path)) {
    if (Number(request.headers.get("content-length") ?? 0) <= VISITOR_BODY) return response;
    return refused(413);
  }

  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  const back = safeReturn(path + request.nextUrl.search);
  if (back) login.searchParams.set("next", back);
  const away = NextResponse.redirect(login);
  for (const cookie of response.cookies.getAll()) away.cookies.set(cookie);
  away.headers.set("Cache-Control", "private, no-store");
  away.headers.set(POLICY, DATA_POLICY);
  return away;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
