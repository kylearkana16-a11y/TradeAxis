"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { MIN_PASSWORD } from "@/lib/auth";
import { updatePassword } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { PasswordField } from "./password-field";

export function ResetForm() {
  const [state, action, pending] = useActionState(updatePassword, {});
  return (
    <>
      <AuthHeading title="Choose a new password">You will sign in again afterwards, on every device.</AuthHeading>
      <form action={action} className="grid gap-4">
        <PasswordField id="password" label="New password" autoComplete="new-password" help={`At least ${MIN_PASSWORD} characters.`} />
        <PasswordField id="repeated" label="Repeat new password" autoComplete="new-password" />
        <AuthMessage error={state.error} />
        <Button type="submit" variant="primary" className="w-full" disabled={pending} aria-busy={pending}>
          {pending ? "Saving…" : "Save password"}
        </Button>
      </form>
    </>
  );
}
