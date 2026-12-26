import "server-only";
import { createServerClient, type CookieMethodsServer, type SetAllCookies } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { PERSONAL } from "@/lib/mode";
import { readServerEnv } from "./env";

/** P2K.6: a browser that was not used for this long is signed out. */
const IDLE_SECONDS = 30 * 86_400;

/** One client per request, never shared. The session cookies are out of reach of scripts in the page. */
export function authClient(methods: CookieMethodsServer): SupabaseClient {
  if (!PERSONAL) throw new Error("The demo has no sign-in.");
  const { supabaseUrl, supabasePublishableKey, appUrl } = readServerEnv();
  const secure = appUrl.startsWith("https:");
  // Supabase's client always asks for 400 days. Renewed with the session, so it counts days without a visit.
  const setAll: SetAllCookies | undefined = methods.setAll && ((list, headers) =>
    methods.setAll!(list.map((c) => ({ ...c, options: { ...c.options, maxAge: Math.min(c.options.maxAge ?? IDLE_SECONDS, IDLE_SECONDS) } })), headers));
  return createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: { ...methods, setAll },
    // `__Host-`: browsers accept the cookie only over https and from this exact host, so no other site under the domain can plant one.
    cookieOptions: { httpOnly: true, sameSite: "lax", secure, path: "/", ...(secure && { name: "__Host-tradeaxis" }) },
  });
}

/**
 * P2K.5: a client that keeps nothing: no cookie is read or written. For work before anyone is signed in, and to check a password again
 * without touching the session in the browser.
 */
export function detachedAuthClient(): SupabaseClient {
  if (!PERSONAL) throw new Error("The demo has no sign-in.");
  const { supabaseUrl, supabasePublishableKey } = readServerEnv();
  return createClient(supabaseUrl, supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/** The client of a page, action or route handler. */
export async function serverAuthClient(): Promise<SupabaseClient> {
  const store = await cookies();
  return authClient({
    getAll: () => store.getAll(),
    setAll(list) {
      try {
        for (const { name, value, options } of list) store.set(name, value, options);
      } catch {
        // A page cannot write cookies. `src/proxy.ts` has already refreshed the session of this request.
      }
    },
  });
}
