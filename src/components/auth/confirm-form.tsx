"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { LinkType } from "@/lib/auth";
import { confirmLink } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { PasswordPair } from "./password-pair";

const TEXT: Record<LinkType, { title: string; text: string; button: string; busy: string }> = {
  signup: { title: "Choose a password", text: "This confirms your email address and creates your account. You sign in with the password afterwards.", button: "Create account", busy: "Creating…" },
  recovery: { title: "Reset password", text: "Continue to choose a new password. The link works once.", button: "Continue", busy: "Checking…" },
  email: { title: "Sign in", text: "Continue to open your workspace. The link works once, in the browser that asked for it.", button: "Sign in", busy: "Signing in…" },
};

/** Opening an emailed link only shows this page. The button uses it up, so a mail scanner cannot. */
export function ConfirmForm({ type, token }: { type: LinkType; token: string }) {
  const [state, action, pending] = useActionState(confirmLink, {});
  const { title, text, button, busy } = TEXT[type];
  return (
    <>
      <AuthHeading title={title}>{text}</AuthHeading>
      <form action={action} className="grid gap-4">
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="token_hash" value={token} />
        {type === "signup" && <PasswordPair label="Password" repeat="Repeat password" />}
        <AuthMessage error={state.error} />
        <Button type="submit" variant="primary" className="w-full" busy={pending}>
          {pending ? busy : button}
        </Button>
      </form>
    </>
  );
}
