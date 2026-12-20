"use client";

import { Copy, TriangleAlert } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { StatLine } from "@/components/common/primitives";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { accountLinks, deletePhrase, hasLinks } from "@/lib/accounts/account-links";
import type { Account } from "@/lib/domain/types";
import { setUi } from "@/state/ui-store";
import { deleteAccount, useWorkspace } from "@/state/workspace-store";
import { focusAccountNotice } from "./account-notice";

const FAILURES = {
  missing: "This account no longer exists. Nothing was deleted.",
  linked: "This account now has linked records. Nothing was deleted.",
  sample: "Sample accounts cannot be deleted. Nothing was deleted.",
};

interface DeleteAccountDialogProps {
  account: Account;
  open: boolean;
  onClose: () => void;
}

export function DeleteAccountDialog({ account, open, onClose }: DeleteAccountDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <DeleteAccountBody account={account} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Mounted only while the dialog is open, so every opening starts with an empty confirmation. */
function DeleteAccountBody({ account }: { account: Account }) {
  const links = accountLinks(account.id, useWorkspace());
  const blocked = hasLinks(links);
  return (
    <>
      <AlertDialogTitle>{blocked ? "Account cannot be deleted" : "Delete account permanently?"}</AlertDialogTitle>
      <AlertDialogDescription>
        {blocked
          ? "This account has linked records. Deletion stays blocked until a policy for removing them is approved, so no financial history is lost."
          : "This permanently removes the account and its strategy plan from this browser. It cannot be undone. Strategies are kept."}
      </AlertDialogDescription>
      <div className="mt-4 rounded-lg border border-border px-3.5 py-2.5">
        <strong className="block font-semibold wrap-anywhere">{account.label}</strong>
        <span className="text-xs text-muted-foreground wrap-anywhere">
          {`${account.name} · ${account.type} · ${account.platform} #${account.login} · ${account.server}`}
        </span>
      </div>
      <div className="mt-2 [&>:last-child]:border-b-0" role="group" aria-label="Linked records">
        <StatLine label="Trades" value={links.trades} />
        <StatLine label="Financial records" value={links.financialRecords} />
        <StatLine label="Certificates" value={links.certificates} />
        <StatLine label="Journal records" value={links.journalRecords} />
      </div>
      {blocked ? (
        <div className="mt-3 flex justify-end">
          <AlertDialogCancel asChild>
            <Button>Close</Button>
          </AlertDialogCancel>
        </div>
      ) : (
        <ConfirmDelete account={account} />
      )}
    </>
  );
}

function ConfirmDelete({ account }: { account: Account }) {
  const phrase = deletePhrase(account);
  const [typed, setTyped] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [error, setError] = useState("");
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

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!matches || submitted.current) return;
    submitted.current = true;
    const outcome = deleteAccount(account.id);
    if (outcome in FAILURES) {
      submitted.current = false;
      return setError(FAILURES[outcome as keyof typeof FAILURES]);
    }
    // The row and this dialog are gone once the stores update.
    setUi({
      accountNotice: `${account.label} was deleted.${outcome === "session" ? " Browser storage is unavailable, so it returns after a reload." : ""}`,
    });
    window.setTimeout(focusAccountNotice);
  }

  return (
    <form onSubmit={submit} autoComplete="off" className="mt-3">
      <p className="mt-0 mb-3 flex items-center gap-2 rounded-lg bg-[var(--redBg)] px-3 py-2 text-xs text-negative">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        Permanent deletion cannot be reversed.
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
        <Button variant="destructive" type="submit" disabled={!matches}>
          Delete account
        </Button>
      </div>
    </form>
  );
}
