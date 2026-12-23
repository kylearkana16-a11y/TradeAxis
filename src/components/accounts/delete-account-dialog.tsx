"use client";

import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { StatLine } from "@/components/common/primitives";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useEffect, useState } from "react";
import { accountLinks, deletePhrase, type AccountLinks } from "@/lib/accounts/account-links";
import type { Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { deleteAccountAction, previewAccountDeletionAction } from "@/server/actions/accounts";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { deleteAccount, dropSavedAccount, useWorkspace } from "@/state/workspace-store";
import { focusAccountNotice } from "./account-notice";

const FAILURES = {
  missing: "This account no longer exists. Nothing was deleted.",
  changed: "The linked records changed while this was open. Nothing was deleted. Review the new counts and confirm again.",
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
  const workspace = useWorkspace();
  // Personal mode: the saved records are counted on the server. Records of this visit that are not saved yet are added to them;
  // financial records are all saved, so the server alone counts them.
  const visit = accountLinks(account.id, PERSONAL ? { ...workspace, cash: [] } : workspace);
  const [saved, setSaved] = useState<{ counts: AccountLinks } | { error: string } | null>(null);
  useEffect(() => {
    if (!PERSONAL) return;
    let current = true;
    callServer(() => previewAccountDeletionAction(account.id)).then((result) => {
      if (current) setSaved(result.ok ? { counts: result.data.counts } : { error: result.error });
    });
    return () => {
      current = false;
    };
  }, [account.id]);
  const counted = saved && "counts" in saved ? saved.counts : null;
  const links: AccountLinks = counted
    ? (Object.fromEntries(Object.entries(visit).map(([key, n]) => [key, n + counted[key as keyof AccountLinks]])) as unknown as AccountLinks)
    : visit;

  async function confirmSaved() {
    if (!counted) return "The linked records are still being counted.";
    const result = await callServer(() => deleteAccountAction(account.id, deletePhrase(account), counted));
    if (!result.ok) {
      // New counts, so the owner reviews them before trying again.
      const again = await callServer(() => previewAccountDeletionAction(account.id));
      if (again.ok) setSaved({ counts: again.data.counts });
      return result.error;
    }
    dropSavedAccount(account.id);
    setUi({ accountNotice: `${account.label} was deleted.` });
    window.setTimeout(focusAccountNotice);
  }

  function confirm() {
    const outcome = deleteAccount(account.id, links);
    if (outcome === "missing" || outcome === "changed") return FAILURES[outcome];
    // The row and this dialog are gone once the stores update.
    setUi({
      accountNotice: `${account.label} was deleted.${outcome === "session" ? " Browser storage is unavailable, so it returns after a reload." : ""}`,
    });
    window.setTimeout(focusAccountNotice);
  }

  return (
    <>
      <AlertDialogTitle>Delete account permanently?</AlertDialogTitle>
      <AlertDialogDescription>
        {PERSONAL
          ? "This permanently removes the account, its connection, its strategy plan and every record listed here from your workspace. It cannot be undone. Strategies, prop firms and other accounts are kept. To keep the history, archive the account instead."
          : "This permanently removes the account, its strategy plan and every record listed here from this browser. It cannot be undone. Strategies and other accounts are kept. To keep the history, archive the account instead."}
      </AlertDialogDescription>
      <div className="mt-4 rounded-lg border border-border px-3.5 py-2.5">
        <strong className="block font-semibold wrap-anywhere">{account.label}</strong>
        <span className="text-xs text-muted-foreground wrap-anywhere">
          {`${account.name} · ${account.type} · ${account.platform} #${account.login} · ${account.server}`}
        </span>
      </div>
      <div className="mt-2 [&>:last-child]:border-b-0" role="group" aria-label="Records that will be deleted">
        <StatLine label="Trades" value={links.trades} />
        <StatLine label="Financial records" value={links.financialRecords} />
        <StatLine label="Certificates" value={links.certificates} />
        <StatLine label="Journal records" value={links.journalRecords} />
        <StatLine label="Goals and limits" value={links.goals} />
      </div>
      {links.generalExpenses > 0 && (
        <p className="mt-2 mb-0 text-xs text-muted-foreground">
          {`General expenses linked to this account: ${links.generalExpenses}. They are kept and only lose the link.`}
        </p>
      )}
      {PERSONAL && !counted && (
        <p role={saved ? "alert" : "status"} className="mt-2 mb-0 text-xs text-muted-foreground">
          {saved && "error" in saved ? saved.error : "Counting linked records…"}
        </p>
      )}
      <ConfirmPhraseForm
        phrase={deletePhrase(account)}
        action="Delete account"
        onConfirm={PERSONAL ? confirmSaved : confirm}
        disabled={PERSONAL && !counted}
      />
    </>
  );
}
