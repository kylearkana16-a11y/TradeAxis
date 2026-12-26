"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { register } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { authLink } from "./login-form";
import { ResendButton } from "./resend-button";

const SENT =
  "Request received. If this address is new here, a message arrives within a few minutes. Check spam too. The newest link works for an hour. If you already have an account, sign in or reset your password.";

export function RegisterForm({ notice }: { notice?: string }) {
  const [state, action, pending] = useActionState(register, {});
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
        <AuthMessage error={state.error} notice={state.sentAt ? SENT : notice} />
        {state.sentAt ? (
          <ResendButton key={state.sentAt} sentAt={state.sentAt} pending={pending} />
        ) : (
          <Button type="submit" variant="primary" className="w-full" busy={pending}>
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
