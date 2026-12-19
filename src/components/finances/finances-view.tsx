"use client";

import { useState } from "react";
import { PageFilters } from "@/components/common/filters";
import { LedgerTable } from "@/components/common/ledger-table";
import { PropCashMetrics } from "@/components/common/metrics";
import { Notice, PageFooter, PageHeader, PanelHead, SectionTitle, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { propCash } from "@/lib/finance/cash";
import { ledgerRecords } from "@/lib/finance/records";
import { accountsInScope, forAccounts, inPeriod } from "@/lib/finance/scope";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { FinancialRecordForm } from "./financial-record-form";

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
  const shown = accountsInScope(accounts, accountFilter);
  const records = forAccounts(inPeriod(cash, period), shown);
  const setEntry = (patch: Partial<typeof financeEntry>) => setUi({ financeEntry: { ...financeEntry, ...patch } });

  return (
    <>
      <PageHeader
        title="Finances"
        description="Record actual account-level expenses, cash receipts and personal transfers."
        actions={
          <>
            <PageFilters trades={forAccounts(inPeriod(trades, period), shown)} />
            <Button variant="primary" onClick={() => setEntry({ open: true })}>
              + Add financial record
            </Button>
          </>
        }
      />
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      {financeEntry.open && (
        <FinancialRecordForm
          account={accounts.find((a) => a.id === financeEntry.accountId) ?? accounts[0]}
          onAccountChange={(accountId) => setEntry({ accountId })}
          onSaved={setMessage}
          onCancel={() => setEntry({ open: false })}
        />
      )}
      <SectionTitle title="Prop firm finances">
        <small>Settled USD · selected period/account</small>
      </SectionTitle>
      <PropCashMetrics cash={propCash(records)} />
      <div className="page-panel">
        <Tabs label="Financial record type" items={TABS} value={financeTab} onChange={(tab) => setUi({ financeTab: tab })} />
        <div className="panel">
          <PanelHead title="Financial records" />
          <LedgerTable records={ledgerRecords(records, financeTab)} />
        </div>
      </div>
      <PageFooter>TradeAxis · Browser-only financial record preview. {storageAvailable ? "" : "Session-only storage."}</PageFooter>
    </>
  );
}
