"use client";

import { Eye, Pencil, Trash2, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { Account } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { useOpen } from "@/state/use-open";
import { AccountEditForm } from "./account-edit-form";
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

/** View, edit and delete controls of one account row. */
export function AccountActions({ account }: { account: Account }) {
  const open = useOpen();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const close = () => setDialog(null);
  // React passes clicks inside the dialogs up to the row, which would open the account. They stop here.
  return (
    <div className="inline-flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      <TooltipProvider delayDuration={300}>
        <ActionButton icon={Eye} tip="View" label={`View ${account.label}`} onClick={() => open.account(account.id)} />
        <ActionButton icon={Pencil} tip="Edit" label={`Edit ${account.label}`} onClick={() => setDialog("edit")} />
        <ActionButton icon={Trash2} tip="Delete" label={`Delete ${account.label}`} destructive onClick={() => setDialog("delete")} />
      </TooltipProvider>
      <DrawerDialog open={dialog === "edit"} onClose={close} title="Edit account">
        <AccountEditForm account={account} onClose={close} />
      </DrawerDialog>
      <DeleteAccountDialog account={account} open={dialog === "delete"} onClose={close} />
    </div>
  );
}
