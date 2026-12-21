import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { cache } from "react";
import { serverAuthClient } from "./auth-client";
import type { VerifiedClaims } from "./db";
import { readServerEnv } from "./env";

export interface Viewer extends VerifiedClaims {
  email: string;
  /** Signed in through a message to the owner's mailbox within the last hour. Allows a new password without the old one. */
  provedMailbox: boolean;
}

const MAILBOX_METHODS = ["recovery", "otp", "magiclink"];
const MAILBOX_SECONDS = 3600;

/** What this app accepts as a session. The signature and expiry are already checked by `getClaims`. */
export function viewerFrom(claims: Record<string, unknown> | undefined, now = Date.now() / 1000): Viewer | null {
  const { ownerId, supabaseUrl } = readServerEnv();
  if (!claims || claims.sub !== ownerId || claims.role !== "authenticated" || claims.is_anonymous) return null;
  if (claims.iss !== `${supabaseUrl}/auth/v1`) return null;
  const methods = Array.isArray(claims.amr) ? (claims.amr as { method?: string; timestamp?: number }[]) : [];
  return {
    sub: ownerId,
    email: String(claims.email ?? ""),
    provedMailbox: methods.some((m) => MAILBOX_METHODS.includes(m.method ?? "") && now - (m.timestamp ?? 0) < MAILBOX_SECONDS),
  };
}

/** The verified owner of this client's session, or null. Never uses `getSession`, which trusts the cookie as it is. */
export async function verifiedViewer(client: SupabaseClient): Promise<Viewer | null> {
  const { data } = await client.auth.getClaims();
  return viewerFrom(data?.claims);
}

export const currentViewer = cache(async () => verifiedViewer(await serverAuthClient()));

/** Every page, action and data function of the personal workspace starts here. */
export async function requireUser(): Promise<Viewer> {
  return (await currentViewer()) ?? redirect("/login");
}
