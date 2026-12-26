"use server";

import type { AuthError } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { cleanCode, emailedLink, isEmail, LINK_RETRY, passwordError, safeReturn } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";
import { waitText } from "@/lib/usage";
import { detachedAuthClient, serverAuthClient } from "@/server/auth-client";
import { DELETE_PHRASE } from "@/lib/account-deletion";
import { deleteAccount, endSessions } from "@/server/dal/identity";
import { readServerEnv } from "@/server/env";
import { clientOf, UNKNOWN_CLIENT } from "@/server/connector-route";
import { rateKey, refundRates, type RuleName, takeRate, takeRates, withTimeout } from "@/server/rate-limit";
import { verifiedViewer, type Viewer } from "@/server/session";
import { refusedAsBot } from "@/server/turnstile";
import { describeFailure } from "./results";

export interface AuthState {
  error?: string;
  /** Set once a message has been asked for. It is the same whether or not the address has an account. */
  sentAt?: number;
}

const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";
const UNAVAILABLE = "Sign-in is unavailable right now. Try again in a moment.";

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};
const emailOf = (form: FormData) => text(form, "email").trim().toLowerCase();

/**
 * P2K.4: the limits of one attempt: the sender's address, then the sender with this email, then the email from everywhere. A refusal never
 * depends on whether the email has an account. A sender without a known address (not behind the hosting proxy) has no limit of its own:
 * everyone would share it.
 */
async function attempt(rules: { address: RuleName; pair?: RuleName; email: RuleName; last?: RuleName }, email: string) {
  const client = clientOf(await headers());
  const uses: (readonly [RuleName, string])[] = [];
  if (client !== UNKNOWN_CLIENT) uses.push([rules.address, client]);
  if (rules.pair) uses.push([rules.pair, `${client} ${email}`]);
  uses.push([rules.email, email]);
  if (rules.last) uses.push([rules.last, email]);
  const verdict = await takeRates(uses);
  return { refused: verdict.ok ? null : `Too many attempts. ${waitText(verdict.retryAfter)}, then try again.`, refund: () => refundRates(uses) };
}

/** The general cause where it reveals nothing about an account, else `generic`. */
function explain(error: AuthError, generic: string): string {
  if (error.code === "over_request_rate_limit") return TOO_MANY;
  return !error.status || error.status >= 500 ? UNAVAILABLE : generic;
}

/**
 * The visitor always gets the same answer. The cause goes to the server's log, without the address. With public registration the work runs
 * after the answer: how long it takes would otherwise tell an address with an account from one without.
 */
async function deliver(purpose: string, work: () => Promise<{ error: AuthError | null }>): Promise<AuthState> {
  const run = async () => {
    const error = await work().then((r) => r.error, (e: unknown) => e as AuthError);
    if (error) console.error(`auth: ${purpose} message not sent (${error.code ?? error.status ?? error.name})`);
  };
  if (readServerEnv().registration) after(run);
  else await run();
  return { sentAt: Date.now() };
}
/** One message a minute to an address, whatever asked for it. Supabase holds the same rule; asking it first would tell the two cases apart. */
const cooldown = () => (readServerEnv().registration ? { last: "messageCooldown" as const } : {});

/** Marks this browser as the one that asked for a sign-in message, so a link somebody else sent cannot sign it in to their account. */
const ASKED = "tradeaxis-asked";
const askedBy = (email: string) => rateKey("asked", email);

/** Ends sessions in TradeAxis's own list too. Failing to never keeps anyone signed in: Supabase's own sign-out follows. */
const endListed = (viewer: Viewer, target: string | null) =>
  withTimeout(endSessions(viewer, target)).catch((error: unknown) => console.error(`auth: session list not updated (${(error as Error)?.name ?? "unknown"})`));

export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const email = emailOf(form);
  const bot = await refusedAsBot(form, "sign-in");
  if (bot) return { error: bot };
  const limit = await attempt({ address: "signInAddress", pair: "signInPair", email: "signInEmail" }, email);
  if (limit.refused) return { error: limit.refused };
  const client = await serverAuthClient();
  const { error } = await client.auth.signInWithPassword({ email, password: text(form, "password") });
  if (error) return { error: explain(error, "The email address or password is incorrect.") };
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    return { error: "The email address or password is incorrect." };
  }
  await limit.refund();
  redirect(safeReturn(form.get("next")) ?? "/");
}

export async function sendCode(_: AuthState, form: FormData): Promise<AuthState> {
  const email = emailOf(form);
  const bot = await refusedAsBot(form, "sign-in-code");
  if (bot) return { error: bot };
  const limit = await attempt({ address: "messageAddress", email: "messageEmail", ...cooldown() }, email);
  if (limit.refused) return { error: limit.refused };
  const { appUrl, registration } = readServerEnv();
  (await cookies()).set(ASKED, askedBy(email), { httpOnly: true, sameSite: "lax", secure: appUrl.startsWith("https:"), path: "/", maxAge: 3600 });
  const client = registration ? detachedAuthClient() : await serverAuthClient();
  return deliver("sign-in", () => client.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: `${appUrl}/auth/callback` } }));
}

export async function verifyCode(_: AuthState, form: FormData): Promise<AuthState> {
  const email = emailOf(form);
  const limit = await attempt({ address: "codeAddress", pair: "codePair", email: "codeEmail" }, email);
  if (limit.refused) return { error: limit.refused };
  const client = await serverAuthClient();
  const { error } = await client.auth.verifyOtp({ email, token: cleanCode(text(form, "code")), type: "email" });
  if (error) return { error: explain(error, "The code is incorrect or has expired. Check it or send a new one.") };
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    return { error: "The code is incorrect or has expired. Check it or send a new one." };
  }
  await limit.refund();
  redirect("/");
}

export async function requestReset(_: AuthState, form: FormData): Promise<AuthState> {
  const email = emailOf(form);
  const bot = await refusedAsBot(form, "recovery");
  if (bot) return { error: bot };
  const limit = await attempt({ address: "messageAddress", email: "messageEmail", ...cooldown() }, email);
  if (limit.refused) return { error: limit.refused };
  const { appUrl, registration } = readServerEnv();
  const client = registration ? detachedAuthClient() : await serverAuthClient();
  return deliver("recovery", () => client.auth.resetPasswordForEmail(email, { redirectTo: `${appUrl}/auth/recovery` }));
}

/**
 * P2K.5: asks for an account. The password is chosen after the emailed link, never here: Supabase keeps the first password an unconfirmed
 * address was given, so whoever registered somebody else's address first would know it. Until then the account holds a random one that
 * nobody sees. An address that already has an account gets the same answer and no message.
 */
export async function register(_: AuthState, form: FormData): Promise<AuthState> {
  if (!PERSONAL || !readServerEnv().registration) return { error: "Registration is not open yet." };
  const email = emailOf(form);
  if (!isEmail(email)) return { error: "Enter a complete email address." };
  const bot = await refusedAsBot(form, "register");
  if (bot) return { error: bot };
  const limit = await attempt({ address: "registerAddress", email: "registerEmail", ...cooldown() }, email);
  if (limit.refused) return { error: limit.refused };
  // A field people never see. Programs that fill in every field get the usual answer, and nothing is sent.
  if (text(form, "website")) return { sentAt: Date.now() };
  return deliver("registration", () =>
    detachedAuthClient().auth.signUp({ email, password: randomBytes(36).toString("base64url"), options: { emailRedirectTo: `${readServerEnv().appUrl}/auth/callback` } }));
}

/**
 * P2K.5: the button behind an emailed link. Opening the link changes nothing, so a mail scanner that opens it uses nothing up. The token
 * works once and for an hour; Supabase checks both.
 */
export async function confirmLink(_: AuthState, form: FormData): Promise<AuthState> {
  const link = PERSONAL ? emailedLink(form.get("type"), form.get("token_hash")) : null;
  if (!link) redirect("/login?notice=link");
  const { type, token: token_hash } = link;
  if (type === "signup" && !readServerEnv().registration) redirect("/login?notice=link");
  const sender = clientOf(await headers());
  const verdict = sender === UNKNOWN_CLIENT ? null : await takeRate("linkAddress", sender);
  if (verdict && !verdict.ok) return { error: `Too many attempts. ${waitText(verdict.retryAfter)}, then try again.` };
  const password = text(form, "password");
  const refused = (error: AuthError | null): never => {
    console.error(`auth: ${type} link refused (${error ? (error.code ?? error.status ?? error.name) : "not accepted"})`);
    redirect(`${LINK_RETRY[type]}?notice=link`);
  };

  if (type === "signup") {
    const problem = passwordError(password, text(form, "repeated"));
    if (problem) return { error: problem };
    const client = detachedAuthClient();
    const { data, error } = await client.auth.verifyOtp({ type, token_hash });
    if (!error?.status && error) return { error: UNAVAILABLE };
    if (error || !data.user) return refused(error);
    const saved = await client.auth.updateUser({ password });
    // Signed out again on purpose: the next step asks for the address, so nobody continues in an account a stranger registered.
    await client.auth.signOut({ scope: "global" });
    if (saved.error) console.error(`auth: first password not saved (${saved.error.code ?? saved.error.status ?? saved.error.name})`);
    redirect(saved.error ? "/forgot-password?notice=confirmed" : "/login?notice=created");
  }

  const client = await serverAuthClient();
  const jar = await cookies();
  // A sign-in link works only in the browser that asked for it. Checked before the token is used, so the right browser still can.
  if (type === "email" && !jar.get(ASKED)?.value) redirect("/login?notice=browser");
  const { data, error } = await client.auth.verifyOtp({ type, token_hash });
  if (error && !error.status) return { error: UNAVAILABLE };
  const other = type === "email" && jar.get(ASKED)?.value !== askedBy(data.user?.email?.toLowerCase() ?? "");
  if (error || other || !(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    return refused(error);
  }
  jar.delete(ASKED);
  redirect(type === "recovery" ? "/reset-password" : "/");
}

/** The user's own password, checked again in a session of its own. Wrong ones count like failed sign-ins. */
async function provePassword(viewer: Viewer, password: string) {
  const limit = await attempt({ address: "signInAddress", pair: "signInPair", email: "signInEmail" }, viewer.email);
  if (limit.refused) return { error: limit.refused };
  const client = detachedAuthClient();
  const { data, error } = await client.auth.signInWithPassword({ email: viewer.email, password });
  if (error) return { error: explain(error, "Your current password is incorrect.") };
  if (data.user?.id !== viewer.sub) return { error: "Your current password is incorrect." };
  await limit.refund();
  return { client };
}

/** P2K.5: a new password from the settings page. It needs the current one, and ends every session. */
export async function changePassword(_: AuthState, form: FormData): Promise<AuthState> {
  const viewer = await verifiedViewer(await serverAuthClient());
  if (!viewer) redirect("/login");
  const password = text(form, "password");
  const problem = passwordError(password, text(form, "repeated"), viewer.email);
  if (problem) return { error: problem };
  const verdict = await takeRate("password", viewer.sub);
  if (!verdict.ok) return { error: `Too many attempts. ${waitText(verdict.retryAfter)}, then try again.` };
  const proof = await provePassword(viewer, text(form, "current"));
  if ("error" in proof) return { error: proof.error };
  const { error } = await proof.client.auth.updateUser({ password });
  if (error) {
    await proof.client.auth.signOut({ scope: "local" });
    return { error: error.code === "same_password" ? "Choose a password you have not used here before." : explain(error, "The password was not changed. Try again.") };
  }
  await endListed(viewer, null);
  await proof.client.auth.signOut({ scope: "global" });
  await (await serverAuthClient()).auth.signOut({ scope: "local" });
  redirect("/login?notice=password");
}

/** P2K.5: permanent deletion. Order: password, private files, then everything else in one database transaction. */
export async function deleteOwnAccount(password: unknown, phrase: unknown): Promise<{ error: string } | { deleted: true }> {
  const session = await serverAuthClient();
  const viewer = await verifiedViewer(session);
  if (!viewer) return { error: "Sign in again first. Nothing was deleted." };
  if (!readServerEnv().registration) return { error: "The owner's account of a personal installation cannot be deleted here." };
  if (phrase !== DELETE_PHRASE) return { error: "The confirmation text does not match. Nothing was deleted." };
  const verdict = await takeRate("password", viewer.sub);
  if (!verdict.ok) return { error: `Too many attempts. ${waitText(verdict.retryAfter)}, then try again. Nothing was deleted.` };
  const proof = await provePassword(viewer, typeof password === "string" ? password : "");
  if ("error" in proof) return { error: `${proof.error} Nothing was deleted.` };
  await proof.client.auth.signOut({ scope: "local" });
  try {
    await deleteAccount(viewer);
  } catch (error) {
    const failure = describeFailure("delete account", error);
    return { error: failure.ok ? "" : failure.error };
  }
  await session.auth.signOut({ scope: "local" });
  return { deleted: true };
}

export async function updatePassword(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  // A session alone is not enough: an unattended browser must not be able to change the password.
  const viewer = await verifiedViewer(client);
  if (!viewer?.provedMailbox) redirect("/forgot-password?notice=link");
  const password = text(form, "password");
  const problem = passwordError(password, text(form, "repeated"), viewer.email);
  if (problem) return { error: problem };
  const verdict = await takeRate("password", viewer.sub);
  if (!verdict.ok) return { error: `Too many attempts. ${waitText(verdict.retryAfter)}, then try again.` };
  const { error } = await client.auth.updateUser({ password });
  if (error?.code === "same_password") return { error: "Choose a password you have not used here before." };
  if (error?.code === "weak_password") return { error: "Choose a stronger password." };
  if (error) return { error: explain(error, "The password was not changed. Ask for a new link.") };
  // Ends every session, so a stolen one stops here too.
  await endListed(viewer, null);
  await client.auth.signOut({ scope: "global" });
  redirect("/login?notice=password");
}

/** The caller then loads the login page anew, which drops every record held in the page's memory. */
export async function signOut(): Promise<void> {
  const client = await serverAuthClient();
  const viewer = await verifiedViewer(client);
  if (viewer?.sessionId) await endListed(viewer, viewer.sessionId);
  await client.auth.signOut({ scope: "local" });
}
