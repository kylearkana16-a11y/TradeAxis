// Creates the one account of this personal workspace, without a password and unconfirmed. The owner then opens "Forgot password" in
// the app: the emailed link confirms the address and lets them choose the password. Usage: npm run owner:create
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Safe to repeat.
import { createInterface } from "node:readline/promises";
import { createClient } from "@supabase/supabase-js";
import { loadLocalEnv, saveLocalEnv } from "./local-env.mjs";
import { exitWithRedactedError } from "./redact.mjs";

// Any failure prints a masked message only, never the raw error (it could hold the service role key).
process.on("uncaughtException", exitWithRedactedError);
process.on("unhandledRejection", exitWithRedactedError);

loadLocalEnv();
const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key } = process.env;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.");

const settings = await (await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })).json();
if (settings.disable_signup !== true || settings.external?.anonymous_users !== false) {
  throw new Error("Public registration or anonymous sign-in is still on. Push supabase/config.toml first.");
}

let email = process.argv[2];
if (!email) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  email = await prompt.question("Owner's email address: ");
  prompt.close();
}
email = email.trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That is not an email address.");

const { auth } = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: known, error } = await auth.admin.listUsers();
if (error) throw new Error(`Could not read the accounts (${error.code ?? error.status}).`);
let owner = known.users.find((user) => user.email === email);
if (!owner && known.users.length > 0) throw new Error("Another account already exists. This workspace has one owner.");
if (!owner) {
  const created = await auth.admin.createUser({ email, email_confirm: false });
  if (created.error) throw new Error(`The account was not created (${created.error.code ?? created.error.status}).`);
  owner = created.data.user;
}
saveLocalEnv({ TRADEAXIS_OWNER_ID: owner.id, NEXT_PUBLIC_APP_MODE: "personal" });
console.log('The owner account is ready. Build and start the app, then choose "Forgot password" to set the password.');
