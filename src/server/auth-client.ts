import "server-only";
import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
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
    // Each emailed link names its own verifier. With one shared verifier, a second request, even a refused one, breaks the link before it.
    auth: { experimental: { appendPkceFlowIdToRedirects: true } },
  });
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
