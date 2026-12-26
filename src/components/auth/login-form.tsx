"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { signIn } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { useBotCheck } from "./bot-check";
import { PasswordField } from "./password-field";

export const authLink = "text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";

export function LoginForm({ notice, next, registration, botKey }: { notice?: string; next?: string | null; registration?: boolean; botKey?: string }) {
  const [state, action, pending] = useActionState(signIn, {});
  const { check, waiting } = useBotCheck(botKey, "sign-in", state);
  // Kept here, because React clears a form's own values after its action.
  const [email, setEmail] = useState("");
  return (
    <>
      <AuthHeading title="Sign in">Open your private trading workspace.</AuthHeading>
      <form action={action} className="grid gap-4">
        {next && <input type="hidden" name="next" value={next} />}
        <TextField
          id="email"
          label="Email address"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <PasswordField id="password" label="Password" autoComplete="current-password" />
        {check}
        <AuthMessage error={state.error} notice={notice} />
        <Button type="submit" variant="primary" className="w-full" busy={pending} disabled={waiting}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <div className="mt-4 flex flex-wrap justify-between gap-2">
        <Link className={authLink} href="/forgot-password">
          Forgot password?
        </Link>
        <Link className={authLink} href="/login/code">
          Sign in by email
        </Link>
      </div>
      {registration && (
        <p className="mt-4 mb-0 border-t border-border pt-4 text-[13px] text-muted-foreground">
          New to TradeAxis?{" "}
          <Link className="font-medium text-foreground underline underline-offset-4" href="/register">
            Create account
          </Link>
        </p>
      )}
    </>
  );
}
