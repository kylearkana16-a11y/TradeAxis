"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { cleanCode, CODE_LENGTH } from "@/lib/auth";
import { sendCode, verifyCode } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { authLink } from "./login-form";
import { ResendButton, SENT_NOTICE } from "./resend-button";

export function CodeForm() {
  const [request, requestAction, sending] = useActionState(sendCode, {});
  const [check, checkAction, checking] = useActionState(verifyCode, {});
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const { sentAt } = request;
  return (
    <>
      <AuthHeading title="Sign in by email">
        {sentAt ? `Enter the ${CODE_LENGTH}-digit code from the email, or open its link in this browser.` : "We will email you a one-time sign-in message."}
      </AuthHeading>
      {sentAt && (
        <form action={checkAction} className="mb-4 grid gap-4">
          <input type="hidden" name="email" value={email} />
          <TextField
            id="code"
            label="Verification code"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={"0".repeat(CODE_LENGTH)}
            className="tracking-[0.3em] tabular-nums"
            value={code}
            onChange={(e) => setCode(cleanCode(e.target.value))}
            autoFocus
            required
          />
          <AuthMessage error={check.error} notice={SENT_NOTICE} />
          <Button type="submit" variant="primary" className="w-full" busy={checking} disabled={code.length < CODE_LENGTH}>
            {checking ? "Checking…" : "Verify code"}
          </Button>
        </form>
      )}
      <form action={requestAction} className="grid gap-4">
        <AuthMessage error={request.error} />
        {sentAt ? (
          <>
            <input type="hidden" name="email" value={email} />
            <ResendButton key={sentAt} sentAt={sentAt} pending={sending} />
          </>
        ) : (
          <>
            <TextField
              id="email"
              label="Email address"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Button type="submit" variant="primary" className="w-full" busy={sending}>
              {sending ? "Sending…" : "Send message"}
            </Button>
          </>
        )}
      </form>
      <Link className={`${authLink} mt-4 inline-block`} href="/login">
        Back to sign in
      </Link>
    </>
  );
}
