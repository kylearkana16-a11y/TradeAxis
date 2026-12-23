import { StatusBadge } from "@/components/ui/badge";
import { isDemo } from "@/lib/accounts/environment";
import type { Account } from "@/lib/domain/types";

/** Subtle marker of a demo account. Its results stay out of real portfolio totals. */
export function DemoBadge({ account }: { account: Pick<Account, "environment"> }) {
  if (!isDemo(account)) return null;
  return (
    <StatusBadge tone="neutral" className="ml-1.5 align-middle" title="Demo account. Not counted in real portfolio totals.">
      Demo
    </StatusBadge>
  );
}
