"use client";

import { Archive, ArchiveRestore, Eye, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { ActionButton } from "@/components/common/action-button";
import { DrawerDialog } from "@/components/ui/dialog";
import type { Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { archiveAccountAction } from "@/server/actions/accounts";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { putSaved, setArchived } from "@/state/workspace-store";
import { AccountEditForm } from "./account-edit-form";
import { focusAccountNotice } from "./account-notice";
import { DeleteAccountDialog } from "./delete-account-dialog";


/** View, edit, archive and permanent delete controls of one account row. Archiving is reversible, so it needs no confirmation. */
export function AccountActions({ account }: { account: Account }) {
  const open = useOpen();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => setDialog(null);
  const archived = Boolean(account.archivedAt);
  const toggleArchive = async () => {
    const result = archived ? `${account.label} was restored.` : `${account.label} was archived. Its history and totals are kept.`;
    if (PERSONAL) {
      if (busy) return;
      setBusy(true);
      const saved = await callServer(() => archiveAccountAction(account.id, !archived));
      setBusy(false);
      if (saved.ok) putSaved({ accounts: [saved.data] });
      setUi({ accountNotice: saved.ok ? result : saved.error });
      window.setTimeout(focusAccountNotice);
      return;
    }
    const stored = setArchived(account.id, !archived);
    setUi({ accountNotice: stored ? result : `${result} This session only; browser storage is unavailable.` });
    // The row may have left the list together with the button that had focus.
    window.setTimeout(focusAccountNotice);
  };
  // React passes clicks inside the dialogs up to the row, which would open the account. They stop here.
  return (
    <div className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>

        <ActionButton icon={Eye} tip="View" label={`View ${account.label}`} onClick={() => open.account(account.id)} />
        <ActionButton icon={Pencil} tip="Edit" label={`Edit ${account.label}`} onClick={() => setDialog("edit")} />
        <ActionButton
          icon={archived ? ArchiveRestore : Archive}
          tip={archived ? "Restore" : "Archive"}
          label={`${archived ? "Restore" : "Archive"} ${account.label}`}
          onClick={toggleArchive}
        />
        <ActionButton icon={Trash2} tip="Delete permanently" label={`Delete ${account.label}`} destructive onClick={() => setDialog("delete")} />

      <DrawerDialog open={dialog === "edit"} onClose={close} title="Edit account">
        <AccountEditForm account={account} onClose={close} />
      </DrawerDialog>
      <DeleteAccountDialog account={account} open={dialog === "delete"} onClose={close} />
    </div>
  );
}
