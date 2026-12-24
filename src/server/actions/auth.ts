"use server";

import type { AuthError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { cleanCode, passwordError, safeReturn } from "@/lib/auth";
import { serverAuthClient } from "@/server/auth-client";
import { readServerEnv } from "@/server/env";
import { verifiedViewer } from "@/server/session";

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

/** The general cause where it reveals nothing about an account, else `generic`. */
function explain(error: AuthError, generic: string): string {
  if (error.code === "over_request_rate_limit") return TOO_MANY;
  return !error.status || error.status >= 500 ? UNAVAILABLE : generic;
}

/** The visitor always gets the same answer. The cause goes to the server's log, without the address. */
function sent(purpose: string, error: AuthError | null): AuthState {
  if (error) console.error(`auth: ${purpose} message not sent (${error.code ?? error.status ?? error.name})`);
  return { sentAt: Date.now() };
}

export async function signIn(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  const { error } = await client.auth.signInWithPassword({ email: emailOf(form), password: text(form, "password") });
  if (error) return { error: explain(error, "The email address or password is incorrect.") };
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    return { error: "The email address or password is incorrect." };
  }
  redirect(safeReturn(form.get("next")) ?? "/");
}

export async function sendCode(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  const { error } = await client.auth.signInWithOtp({
    email: emailOf(form),
    options: { shouldCreateUser: false, emailRedirectTo: `${readServerEnv().appUrl}/auth/callback` },
  });
  return sent("sign-in", error);
}

export async function verifyCode(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  const { error } = await client.auth.verifyOtp({ email: emailOf(form), token: cleanCode(text(form, "code")), type: "email" });
  if (error) return { error: explain(error, "The code is incorrect or has expired. Check it or send a new one.") };
  if (!(await verifiedViewer(client))) {
    await client.auth.signOut({ scope: "local" });
    return { error: "The code is incorrect or has expired. Check it or send a new one." };
  }
  redirect("/");
}

export async function requestReset(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  const { error } = await client.auth.resetPasswordForEmail(emailOf(form), { redirectTo: `${readServerEnv().appUrl}/auth/recovery` });
  return sent("recovery", error);
}

export async function updatePassword(_: AuthState, form: FormData): Promise<AuthState> {
  const client = await serverAuthClient();
  // A session alone is not enough: an unattended browser must not be able to change the password.
  if (!(await verifiedViewer(client))?.provedMailbox) redirect("/forgot-password?notice=link");
  const password = text(form, "password");
  const problem = passwordError(password, text(form, "repeated"));
  if (problem) return { error: problem };
  const { error } = await client.auth.updateUser({ password });
  if (error?.code === "same_password") return { error: "Choose a password you have not used here before." };
  if (error?.code === "weak_password") return { error: "Choose a stronger password." };
  if (error) return { error: explain(error, "The password was not changed. Ask for a new link.") };
  // Ends every session, so a stolen one stops here too.
  await client.auth.signOut({ scope: "global" });
  redirect("/login?notice=password");
}

/** The caller then loads the login page anew, which drops every record held in the page's memory. */
export async function signOut(): Promise<void> {
  await (await serverAuthClient()).auth.signOut({ scope: "local" });
}
