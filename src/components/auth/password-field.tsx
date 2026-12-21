"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function PasswordField({ label, help, id, ...input }: ComponentProps<"input"> & { id: string; label: string; help?: string }) {
  const [shown, setShown] = useState(false);
  const action = shown ? "Hide password" : "Show password";
  return (
    <Field label={label} htmlFor={id} help={help}>
      <div className="relative">
        <Input id={id} name={id} type={shown ? "text" : "password"} className="pr-10" required {...input} />
        <Button
          variant="ghost"
          size="iconSmall"
          className="absolute top-0.5 right-0.5"
          aria-label={action}
          aria-pressed={shown}
          title={action}
          onClick={() => setShown(!shown)}
        >
          {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </Button>
      </div>
    </Field>
  );
}
