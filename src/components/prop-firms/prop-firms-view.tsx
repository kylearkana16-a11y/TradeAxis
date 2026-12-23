"use client";

import { Glyph } from "@/components/ui/glyph";
import { Card } from "@/components/ui/card";
import { AccountNotice } from "@/components/accounts/account-notice";
import { AccountList } from "@/components/accounts/account-list";
import { PageFilters } from "@/components/common/filters";
import { PropCashMetrics } from "@/components/common/metrics";
import { PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { isActive, isProp, type Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { propCash } from "@/lib/finance/cash";
import { accountChoices, accountsInScope, firmNames, forAccounts, inPeriod } from "@/lib/finance/scope";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useFirms, useWorkspace, useWorkspaceStatus } from "@/state/workspace-store";
import { useState } from "react";
import { WorkspaceEmpty } from "@/components/accounts/workspace-empty";
import { FirmActions, FirmDialog } from "./firm-dialogs";

interface FirmGroup {
  key: string;
  title: string;
  /** Active prop accounts of the firm. */
  rows: Account[];
  /** A saved firm of a personal workspace, with every account it has, archived ones included. */
  saved?: { firm: { id: string; name: string; code: string }; accounts: number };
}

export function PropFirmsView() {
  const { period, accountFilter } = useUi("period", "accountFilter");
  const { accounts, trades, cash } = useWorkspace();
  const firms = useFirms();
  const status = useWorkspaceStatus();
  const [adding, setAdding] = useState(false);
  const open = useOpen();
  const shown = accountChoices(accounts, accountFilter);
  // Totals of a group leave demo accounts out; the list still shows them.
  const counted = accountsInScope(accounts, accountFilter);
  const active = accounts.filter((a) => isProp(a) && isActive(a));
  // A personal workspace groups by its saved firms, so a firm without accounts is listed too. The demo groups by name.
  const groups: FirmGroup[] = PERSONAL
    ? firms.map((firm) => ({
        key: firm.id,
        title: firm.name,
        rows: active.filter((a) => a.firmId === firm.id),
        saved: { firm, accounts: accounts.filter((a) => a.firmId === firm.id).length },
      }))
    : firmNames(accounts.filter(isActive)).map((firm) => ({ key: firm, title: firm, rows: active.filter((a) => a.name === firm) }));

  return (
    <>
      <PageHeader
        title="Prop firms"
        description="Track purchased challenges, funded accounts, paid costs and payouts."
        actions={
          PERSONAL ? (
            <div className="flex flex-wrap items-center gap-2">
              <PageFilters trades={forAccounts(inPeriod(trades, period), shown)} />
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Glyph char="+" /> Add prop firm
              </Button>
            </div>
          ) : (
            <PageFilters trades={forAccounts(inPeriod(trades, period), shown)} />
          )
        }
      />
      {PERSONAL && <FirmDialog open={adding} onClose={() => setAdding(false)} />}
      <PropCashMetrics cash={propCash(forAccounts(inPeriod(cash, period), counted))} />
      <AccountNotice className="mt-4" />
      {PERSONAL && <WorkspaceEmpty status={status} empty={!firms.length} text="No prop firms yet. Add one here, or save a prop account under Account connections." />}
      {groups.map(({ key, title, rows, saved }) => (
        <Card key={key} className="panel page-panel">
          <PanelHead title={title}>
            <div className="inline-flex items-center gap-1">
              {rows.length > 0 && (
                <Button size="small" onClick={() => open.financeEntry(rows[0].id)}>
                  <Glyph char="+" /> Financial entry
                </Button>
              )}
              {saved && <FirmActions firm={saved.firm} accounts={saved.accounts} />}
            </div>
          </PanelHead>
          <AccountList accounts={rows.filter((a) => shown.includes(a))} />
        </Card>
      ))}
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </>
  );
}
