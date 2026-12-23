"use client";

import { Pencil, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ActionButton } from "@/components/common/action-button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import { formText, TextField } from "@/components/ui/field";
import type { FirmRecord } from "@/lib/accounts/account-input";
import { createFirmAction, deleteFirmAction, updateFirmAction } from "@/server/actions/accounts";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { dropFirm, putSaved } from "@/state/workspace-store";
import { focusAccountNotice } from "@/components/accounts/account-notice";

const announce = (text: string) => {
  setUi({ accountNotice: text });
  window.setTimeout(focusAccountNotice);
};

/** Adds or renames a saved prop firm. A name that differs from another firm's only in letter case or spacing is refused. */
export function FirmDialog({ firm, open, onClose }: { firm?: FirmRecord; open: boolean; onClose: () => void }) {
  return (
    <DrawerDialog open={open} onClose={onClose} title={firm ? "Edit prop firm" : "Add prop firm"}>
      <FirmForm firm={firm} onClose={onClose} />
    </DrawerDialog>
  );
}

function FirmForm({ firm, onClose }: { firm?: FirmRecord; onClose: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const fields = { name: formText(form, "firmName"), code: formText(form, "firmCode") };
    if (!fields.name) return setError("Enter the prop firm name.");
    setSaving(true);
    const result = await callServer(() => (firm ? updateFirmAction(firm.id, fields) : createFirmAction(fields)));
    setSaving(false);
    if (!result.ok) return setError(result.error);
    putSaved({ firms: [result.data.firm], accounts: result.data.accounts });
    announce(firm ? "Prop firm updated. Its accounts show the new name." : "Prop firm added.");
    onClose();
  }

  return (
    <form onSubmit={submit} autoComplete="off" noValidate>
      <p className="mt-0">
        {firm ? "Renaming changes the name shown on every account of this firm. Their records stay as they are." : "No account is created."}
      </p>
      <div className="grid gap-3.5">
        <TextField id="firmName" label="Prop firm name" defaultValue={firm?.name} required maxLength={80} />
        <TextField id="firmCode" label="Short code (optional)" defaultValue={firm?.code} maxLength={3} help="Up to 3 letters or digits for the icon." />
      </div>
      <div role="alert" className="mt-3 min-h-5 text-xs text-negative">
        {error}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : firm ? "Save changes" : "Add prop firm"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Edit and delete controls of one saved firm. A firm with accounts, archived ones included, cannot be deleted: its accounts are never
 * deleted or moved along with it. The server checks this again.
 */
export function FirmActions({ firm, accounts }: { firm: FirmRecord; accounts: number }) {
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const close = () => {
    setDialog(null);
    setError("");
  };

  async function remove() {
    setDeleting(true);
    const result = await callServer(() => deleteFirmAction(firm.id));
    setDeleting(false);
    if (!result.ok) return setError(result.error);
    dropFirm(firm.id);
    announce(`${firm.name} was deleted. No account was changed.`);
    close();
  }

  return (
    <div className="inline-flex items-center gap-0.5">
      <ActionButton icon={Pencil} tip="Edit firm" label={`Edit ${firm.name}`} onClick={() => setDialog("edit")} />
      <ActionButton icon={Trash2} tip="Delete firm" label={`Delete ${firm.name}`} destructive onClick={() => setDialog("delete")} />
      <FirmDialog firm={firm} open={dialog === "edit"} onClose={close} />
      <AlertDialog open={dialog === "delete"} onOpenChange={(next) => !next && close()}>
        <AlertDialogContent>
          <AlertDialogTitle>{accounts ? "This firm has accounts" : "Delete prop firm?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {accounts
              ? `${firm.name} has ${accounts} account${accounts === 1 ? "" : "s"}, archived ones included. A firm is never deleted together with its accounts. Move each account to another firm by editing it, or delete it first.`
              : `${firm.name} has no accounts. Deleting it changes nothing else.`}
          </AlertDialogDescription>
          <div role="alert" className="mt-3 min-h-4 text-xs text-negative">
            {error}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button>{accounts ? "Close" : "Cancel"}</Button>
            </AlertDialogCancel>
            {!accounts && (
              <Button variant="destructive" disabled={deleting} onClick={remove}>
                {deleting ? "Deleting…" : "Delete firm"}
              </Button>
            )}
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
