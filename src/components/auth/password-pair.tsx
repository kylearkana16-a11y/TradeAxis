"use client";

import { Check, Circle } from "lucide-react";
import { useState } from "react";
import { MIN_PASSWORD } from "@/lib/auth";
import { PasswordField } from "./password-field";

/** A new password, typed twice, with its two visible rules ticked while typing. The server checks them again, and refuses easy ones. */
export function PasswordPair({ label, repeat }: { label: string; repeat: string }) {
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const rules = [
    { text: `At least ${MIN_PASSWORD} characters`, met: password.length >= MIN_PASSWORD },
    { text: "Both passwords match", met: password !== "" && password === repeated },
  ];
  return (
    <>
      <PasswordField id="password" label={label} autoComplete="new-password" aria-describedby="passwordRules" value={password} onChange={(e) => setPassword(e.target.value)} />
      <PasswordField id="repeated" label={repeat} autoComplete="new-password" value={repeated} onChange={(e) => setRepeated(e.target.value)} />
      <ul id="passwordRules" className="password-rules">
        {rules.map(({ text, met }) => (
          <li key={text} data-met={met || undefined}>
            {met ? <Check aria-hidden="true" /> : <Circle aria-hidden="true" />}
            {text}
            <span className="sr-only">{met ? ": done" : ": not yet"}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
