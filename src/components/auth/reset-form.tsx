"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { updatePassword } from "@/server/actions/auth";
import { AuthHeading, AuthMessage } from "./auth-card";
import { PasswordPair } from "./password-pair";

export function ResetForm() {
  const [state, action, pending] = useActionState(updatePassword, {});
  return (
    <>
      <AuthHeading title="Choose a new password">You will sign in again afterwards, on every device.</AuthHeading>
      <form action={action} className="grid gap-4">
        <PasswordPair label="New password" repeat="Repeat new password" />
        <AuthMessage error={state.error} />
        <Button type="submit" variant="primary" className="w-full" busy={pending}>
          {pending ? "Saving…" : "Save password"}
        </Button>
      </form>
    </>
  );
}
