"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { register } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { useBotCheck } from "./bot-check";
import { authLink } from "./login-form";
import { ResendButton } from "./resend-button";

const SENT =
  "Request received. If this address is new here, a message arrives within a few minutes. Check spam too. The newest link works for an hour. If you already have an account, sign in or reset your password.";

export function RegisterForm({ notice, botKey }: { notice?: string; botKey?: string }) {
  const [state, action, pending] = useActionState(register, {});
  const { check, waiting } = useBotCheck(botKey, "register", state);
  const [email, setEmail] = useState("");
  return (
    <>
      <AuthHeading title="Create account">Enter your email address. The link we send lets you choose a password.</AuthHeading>
      <form action={action} className="grid gap-4">
        <TextField id="email" label="Email address" type="email" autoComplete="username" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} required />
        {/* Nobody sees or reaches this field. Programs that fill in everything do. */}
        <div className="sr-only" aria-hidden="true">
          <input name="website" type="text" tabIndex={-1} autoComplete="off" aria-label="Leave empty" />
        </div>
        {check}
        <AuthMessage error={state.error} notice={state.sentAt ? SENT : notice} />
        {state.sentAt ? (
          <ResendButton key={state.sentAt} sentAt={state.sentAt} pending={pending} waiting={waiting} />
        ) : (
          <Button type="submit" variant="primary" className="w-full" busy={pending} disabled={waiting}>
            {pending ? "Sending…" : "Create account"}
          </Button>
        )}
      </form>
      <Link className={`${authLink} mt-4 inline-block`} href="/login">
        Already have an account? Sign in
      </Link>
    </>
  );
}
