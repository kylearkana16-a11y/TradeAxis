"use client";

import { useEffect } from "react";
import { Notice } from "@/components/common/primitives";
import { cn } from "@/lib/utils";
import { setUi, useUi } from "@/state/ui-store";

const NOTICE_ID = "account-notice";

/** Result of the last account change. It takes focus after a deletion, because the row that had it is gone. */
export function AccountNotice({ className }: { className?: string }) {
  const { accountNotice } = useUi("accountNotice");
  useEffect(() => () => setUi({ accountNotice: "" }), []);
  return (
    <div id={NOTICE_ID} role="status" tabIndex={-1} className="focus:outline-none">
      {accountNotice && <Notice className={cn("mb-0", className)}>{accountNotice}</Notice>}
    </div>
  );
}

export const focusAccountNotice = () => document.getElementById(NOTICE_ID)?.focus();
