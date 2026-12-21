"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { requestReset } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { authLink } from "./login-form";
import { ResendButton, SENT_NOTICE } from "./resend-button";

export function ForgotForm({ notice }: { notice?: string }) {
  const [state, action, pending] = useActionState(requestReset, {});
  const [email, setEmail] = useState("");
  return (
    <>
      <AuthHeading title="Reset password">We will email you a link. Open it in this browser.</AuthHeading>
      <form action={action} className="grid gap-4">
        <TextField
          id="email"
          label="Email address"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <AuthMessage notice={state.sentAt ? SENT_NOTICE : notice} />
        {state.sentAt ? (
          <ResendButton key={state.sentAt} sentAt={state.sentAt} pending={pending} />
        ) : (
          <Button type="submit" variant="primary" className="w-full" disabled={pending} aria-busy={pending}>
            {pending ? "Sending…" : "Send reset link"}
          </Button>
        )}
      </form>
      <Link className={`${authLink} mt-4 inline-block`} href="/login">
        Back to sign in
      </Link>
    </>
  );
}
