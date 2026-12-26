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
  /** Passed a second factor in this session. Nothing asks for one yet (docs/backend/security.md, "Two-factor readiness"). */
  secondFactor: boolean;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const MAILBOX_METHODS = ["recovery", "otp", "magiclink"];
const MAILBOX_SECONDS = 3600;

/** What this app accepts as a session. The signature and expiry are already checked by `getClaims`. */
export function viewerFrom(claims: Record<string, unknown> | undefined, now = Date.now() / 1000): Viewer | null {
  const { ownerId, registration, supabaseUrl } = readServerEnv();
  if (!claims || claims.role !== "authenticated" || claims.is_anonymous) return null;
  const sub = claims.sub;
  // Supabase issues a session only once the address is confirmed.
  if (typeof sub !== "string" || !UUID.test(sub) || (registration ? !claims.email : sub !== ownerId)) return null;
  if (claims.iss !== `${supabaseUrl}/auth/v1`) return null;
  const methods = Array.isArray(claims.amr) ? (claims.amr as { method?: string; timestamp?: number }[]) : [];
  return {
    sub,
    ...(typeof claims.session_id === "string" && UUID.test(claims.session_id) && { sessionId: claims.session_id }),
    email: String(claims.email ?? ""),
    provedMailbox: methods.some((m) => MAILBOX_METHODS.includes(m.method ?? "") && now - (m.timestamp ?? 0) < MAILBOX_SECONDS),
    secondFactor: claims.aal === "aal2",
  };
}

/** The verified user of this client's session, or null. Never uses `getSession`, which trusts the cookie as it is. */
export async function verifiedViewer(client: SupabaseClient): Promise<Viewer | null> {
  const { data } = await client.auth.getClaims();
  return viewerFrom(data?.claims);
}

export const currentViewer = cache(async () => verifiedViewer(await serverAuthClient()));

/** Every page, action and data function of a private workspace starts here. */
export async function requireUser(): Promise<Viewer> {
  return (await currentViewer()) ?? redirect("/login");
}
