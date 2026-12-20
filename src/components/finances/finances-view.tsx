"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState } from "react";
import { PageFilters } from "@/components/common/filters";
import { LedgerTable } from "@/components/common/ledger-table";
import { PropCashMetrics } from "@/components/common/metrics";
import { Notice, PageFooter, PageHeader, PanelHead, SectionTitle, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { isActive, type CashRecord } from "@/lib/domain/types";
import { propCash } from "@/lib/finance/cash";
import { ledgerRecords } from "@/lib/finance/records";
import { accountsInScope, cashInScope, forAccounts, inPeriod } from "@/lib/finance/scope";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { FinancialRecordForm } from "./financial-record-form";
import { SettlePayoutForm } from "./settle-payout-form";

const TABS = [
  ["prop", "Prop ledger"],
  ["pending", "Pending payouts"],
  ["transfer", "Personal transfers"],
  ["liveExpense", "Live account expenses"],
  ["overhead", "General expenses"],
] as const;

export function FinancesView() {
  const { period, accountFilter, financeTab, financeEntry } = useUi();
  const { accounts, trades, cash, storageAvailable } = useWorkspace();
  const [message, setMessage] = useState("");
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const settling = cash.find((r) => r.id === settlingId && r.group === "pending");
  const shown = accountsInScope(accounts, accountFilter);
  const records = cashInScope(inPeriod(cash, period), accounts, accountFilter);
  const active = accounts.filter(isActive);
  const entryAccount = active.find((a) => a.id === financeEntry.accountId) ?? active[0];
  const setEntry = (patch: Partial<typeof financeEntry>) => setUi({ financeEntry: { ...financeEntry, ...patch } });

  const settle = (record: CashRecord) => {
    setMessage("");
    setEntry({ open: false });
    setSettlingId(record.id);
    window.scrollTo(0, 0);
  };

  return (
    <>
      <PageHeader
        title="Finances"
        description="Record actual account-level expenses, cash receipts and personal transfers."
        actions={
          <>
            <PageFilters trades={forAccounts(inPeriod(trades, period), shown)} />
            <Button variant="primary" onClick={() => {
                setSettlingId(null);
                setEntry({ open: true });
              }}>
              <Glyph char="+" /> Add financial record
            </Button>
          </>
        }
      />
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      {financeEntry.open && entryAccount && (
        <FinancialRecordForm
          account={entryAccount}
          onAccountChange={(accountId) => setEntry({ accountId })}
          onSaved={setMessage}
          onCancel={() => setEntry({ open: false })}
        />
      )}
      {settling && (
        <SettlePayoutForm key={settling.id} payout={settling} onSaved={setMessage} onCancel={() => setSettlingId(null)} />
      )}
      <SectionTitle title="Prop firm finances">
        <small>Settled USD · selected period/account</small>
      </SectionTitle>
      <PropCashMetrics cash={propCash(records)} />
      <div className="page-panel">
        <Tabs className="my-4" label="Financial record type" items={TABS} value={financeTab} onChange={(tab) => setUi({ financeTab: tab })} />
        <Card className="panel">
          <PanelHead title="Financial records" />
          <LedgerTable records={ledgerRecords(records, financeTab)} onSettle={financeTab === "pending" ? settle : undefined} />
        </Card>
      </div>
      <PageFooter>TradeAxis · Browser-only financial record preview. {storageAvailable ? "" : "Session-only storage."}</PageFooter>
    </>
  );
}
