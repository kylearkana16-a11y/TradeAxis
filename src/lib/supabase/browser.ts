import { createBrowserClient } from "@supabase/ssr";

/**
 * Supabase in the browser, with the public key only. It sees no session, because the session cookies are httpOnly: sign-in and every
 * private read go through the server. Later phases use it for uploads to signed addresses.
 */
export const browserSupabase = () =>
  createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!);
