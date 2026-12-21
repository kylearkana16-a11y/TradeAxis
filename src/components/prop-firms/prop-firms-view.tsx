"use client";

import { Glyph } from "@/components/ui/glyph";
import { Card } from "@/components/ui/card";
import { AccountNotice } from "@/components/accounts/account-notice";
import { AccountList } from "@/components/accounts/account-list";
import { PageFilters } from "@/components/common/filters";
import { PropCashMetrics } from "@/components/common/metrics";
import { PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { isActive, isProp } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { accountsInScope, firmNames, forAccounts, inPeriod } from "@/lib/finance/scope";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

export function PropFirmsView() {
  const { period, accountFilter } = useUi("period", "accountFilter");
  const { accounts, trades, cash } = useWorkspace();
  const open = useOpen();
  const shown = accountsInScope(accounts, accountFilter);

  return (
    <>
      <PageHeader
        title="Prop firms"
        description="Track purchased challenges, funded accounts, paid costs and payouts."
        actions={<PageFilters trades={forAccounts(inPeriod(trades, period), shown)} />}
      />
      <PropCashMetrics cash={propCash(forAccounts(inPeriod(cash, period), shown))} />
      <AccountNotice className="mt-4" />
      {firmNames(accounts.filter(isActive)).map((firm) => {
        const ofFirm = accounts.filter((a) => isProp(a) && isActive(a) && a.name === firm);
        return (
          <Card key={firm} className="panel page-panel">
            <PanelHead title={firm}>
              <Button size="small" onClick={() => open.financeEntry(ofFirm[0].id)}>
                <Glyph char="+" /> Financial entry
              </Button>
            </PanelHead>
            <AccountList accounts={ofFirm.filter((a) => shown.includes(a))} />
          </Card>
        );
      })}
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </>
  );
}
