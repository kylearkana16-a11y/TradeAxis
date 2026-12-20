"use client";

import { Archive, ArchiveRestore, Eye, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { Account } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { setUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { setArchived } from "@/state/workspace-store";
import { AccountEditForm } from "./account-edit-form";
import { focusAccountNotice } from "./account-notice";
import { DeleteAccountDialog } from "./delete-account-dialog";

function ActionButton({ icon: Icon, tip, label, destructive, onClick }: { icon: LucideIcon; tip: string; label: string; destructive?: boolean; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="iconSmall"
          aria-label={label}
          className={cn(destructive ? "text-negative hover:bg-[var(--redBg)]" : "text-muted-foreground hover:bg-subtle hover:text-foreground")}
          onClick={onClick}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}

/** View, edit, archive and permanent delete controls of one account row. Archiving is reversible, so it needs no confirmation. */
export function AccountActions({ account }: { account: Account }) {
  const open = useOpen();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = () => setDialog(null);
  const archived = Boolean(account.archivedAt);
  const toggleArchive = () => {
    const stored = setArchived(account.id, !archived);
    const result = archived ? `${account.label} was restored.` : `${account.label} was archived. Its history and totals are kept.`;
    setUi({ accountNotice: stored ? result : `${result} This session only; browser storage is unavailable.` });
    // The row may have left the list together with the button that had focus.
    window.setTimeout(focusAccountNotice);
  };
  // React passes clicks inside the dialogs up to the row, which would open the account. They stop here.
  return (
    <div className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <TooltipProvider delayDuration={300}>
        <ActionButton icon={Eye} tip="View" label={`View ${account.label}`} onClick={() => open.account(account.id)} />
        <ActionButton icon={Pencil} tip="Edit" label={`Edit ${account.label}`} onClick={() => setDialog("edit")} />
        <ActionButton
          icon={archived ? ArchiveRestore : Archive}
          tip={archived ? "Restore" : "Archive"}
          label={`${archived ? "Restore" : "Archive"} ${account.label}`}
          onClick={toggleArchive}
        />
        <ActionButton icon={Trash2} tip="Delete permanently" label={`Delete ${account.label}`} destructive onClick={() => setDialog("delete")} />
      </TooltipProvider>
      <DrawerDialog open={dialog === "edit"} onClose={close} title="Edit account">
        <AccountEditForm account={account} onClose={close} />
      </DrawerDialog>
      <DeleteAccountDialog account={account} open={dialog === "delete"} onClose={close} />
    </div>
  );
}
