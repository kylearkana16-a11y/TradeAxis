import "server-only";
import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { PERSONAL } from "@/lib/mode";
import { readServerEnv } from "./env";

/** One client per request, never shared. The session cookies are out of reach of scripts in the page. */
export function authClient(methods: CookieMethodsServer): SupabaseClient {
  if (!PERSONAL) throw new Error("The demo has no sign-in.");
  const { supabaseUrl, supabasePublishableKey, appUrl } = readServerEnv();
  return createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: methods,
    cookieOptions: { httpOnly: true, sameSite: "lax", secure: appUrl.startsWith("https:"), path: "/" },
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
