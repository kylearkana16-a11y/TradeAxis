"use client";

import { Copy, TriangleAlert } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { AlertDialogCancel } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

interface ConfirmPhraseFormProps {
  /** Text that must be typed character for character. */
  phrase: string;
  action: string;
  /** Runs once. A returned text is shown as the reason nothing was deleted. */
  onConfirm: () => string | void | Promise<string | void>;
  /** Not ready to confirm yet, for example while the records are being counted. */
  disabled?: boolean;
  /** Replaces the permanent-deletion warning for a removal that keeps an audited record. */
  warning?: string;
  working?: string;
}

/** Exact-text confirmation of every permanent deletion. Used inside an Alert Dialog. */
export function ConfirmPhraseForm({ phrase, action, onConfirm, disabled, warning = "Permanent deletion cannot be reversed.", working: busy = "Deleting…" }: ConfirmPhraseFormProps) {
  const [typed, setTyped] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const submitted = useRef(false);
  const matches = typed === phrase;

  async function copy() {
    try {
      await navigator.clipboard.writeText(phrase);
      setCopyStatus("Copied.");
    } catch {
      setCopyStatus("Copying is not available here. Type the text instead.");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!matches || disabled || submitted.current) return;
    submitted.current = true;
    const pending = onConfirm();
    if (pending instanceof Promise) setWorking(true);
    const failure = await pending;
    if (!failure) return;
    submitted.current = false;
    setWorking(false);
    setError(failure);
  }

  return (
    <form onSubmit={submit} autoComplete="off" className="mt-3">
      <p className="mt-0 mb-3 flex items-center gap-2 rounded-lg bg-[var(--redBg)] px-3 py-2 text-xs text-negative">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        {warning}
      </p>
      <Label htmlFor="deleteConfirmation" className="block">
        Enter this text exactly to confirm
      </Label>
      <div className="my-1.5 flex items-center justify-between gap-2">
        <code className="min-w-0 rounded-md bg-subtle px-2 py-1.5 font-mono text-xs whitespace-pre-wrap wrap-anywhere">{phrase}</code>
        <Button size="small" onClick={copy}>
          <Copy aria-hidden="true" />
          Copy confirmation
        </Button>
      </div>
      <Input
        id="deleteConfirmation"
        value={typed}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(e) => {
          setTyped(e.target.value);
          setError("");
        }}
      />
      <div role="status" className="mt-1 min-h-4 text-xs text-muted-foreground">
        {copyStatus}
      </div>
      <div role="alert" className="text-xs text-negative">
        {error}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <AlertDialogCancel asChild>
          <Button>Cancel</Button>
        </AlertDialogCancel>
        <Button variant="destructive" type="submit" busy={working} disabled={!matches || disabled}>
          {working ? busy : action}
        </Button>
      </div>
    </form>
  );
}
