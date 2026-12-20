"use client";

import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { StatLine } from "@/components/common/primitives";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { accountLinks, deletePhrase } from "@/lib/accounts/account-links";
import type { Account } from "@/lib/domain/types";
import { setUi } from "@/state/ui-store";
import { deleteAccount, useWorkspace } from "@/state/workspace-store";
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
  const links = accountLinks(account.id, useWorkspace());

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
        This permanently removes the account, its strategy plan and every record listed here from this browser. It cannot be undone. Strategies and
        other accounts are kept. To keep the history, archive the account instead.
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
      <ConfirmPhraseForm phrase={deletePhrase(account)} action="Delete account" onConfirm={confirm} />
    </>
  );
}
