import { NextResponse, type NextRequest } from "next/server";
import { isConnectorPath, isPublicPath, safeReturn } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";
import { authClient } from "@/server/auth-client";
import { verifiedViewer } from "@/server/session";

/** Sign-in and recovery forms are a few hundred bytes. Only a signed-in user may send more (reports and files). */
const VISITOR_BODY = 64_000;

/** Refreshes the session and turns visitors away. Never the only check: pages and data functions call `requireUser`. */
export async function proxy(request: NextRequest) {
  if (!PERSONAL) return NextResponse.next();
  // Connector requests carry no session; their routes check the device token or pairing code themselves.
  if (isConnectorPath(request.nextUrl.pathname)) return NextResponse.next();
  let response = NextResponse.next({ request });
  const client = authClient({
    getAll: () => request.cookies.getAll(),
    setAll(list, headers) {
      for (const { name, value } of list) request.cookies.set(name, value);
      response = NextResponse.next({ request });
      for (const { name, value, options } of list) response.cookies.set(name, value, options);
      for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
    },
  });
  if (await verifiedViewer(client)) return response;
  if (isPublicPath(request.nextUrl.pathname)) {
    if (Number(request.headers.get("content-length") ?? 0) <= VISITOR_BODY) return response;
    return new NextResponse(null, { status: 413, headers: { "cache-control": "no-store" } });
  }

  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  const back = safeReturn(request.nextUrl.pathname + request.nextUrl.search);
  if (back) login.searchParams.set("next", back);
  const refused = NextResponse.redirect(login);
  for (const cookie of response.cookies.getAll()) refused.cookies.set(cookie);
  refused.headers.set("Cache-Control", "private, no-store");
  return refused;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
