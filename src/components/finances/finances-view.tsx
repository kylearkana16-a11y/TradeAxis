"use client";

import { reportingCurrency } from "@/lib/finance/reporting";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useEffect, useState } from "react";
import { isDemo } from "@/lib/accounts/environment";
import { DataTable } from "@/components/common/data-table";
import { PageFilters } from "@/components/common/filters";
import { LedgerTable } from "@/components/common/ledger-table";
import { AllFinanceMetrics, GeneralMetrics, LiveTradingMetrics, PropCashMetrics } from "@/components/common/metrics";
import { Badge, Notice, PageFooter, PageHeader, PanelHead, SectionTitle, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import type { CashRecord } from "@/lib/domain/types";
import { currencyOf } from "@/lib/finance/cash";
import { reminders, type Reminder } from "@/lib/finance/general";
import { FINANCE_SCOPES, FINANCE_TABS, inFinanceScope, ledgerRecords, type FinanceScope } from "@/lib/finance/records";
import { accountsInScope, cashInScope, forAccounts, inPeriod } from "@/lib/finance/scope";
import { deductibilityTotals, financialSummary } from "@/lib/finance/summary";
import { tradeStats } from "@/lib/finance/trading";
import { formatMoney, plural } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { FinancialRecordForm } from "./financial-record-form";
import { DeleteRecordDialog, RecordDetails } from "./record-dialogs";
import { PayoutDialog } from "./payout-dialog";
import { SettlePayoutForm } from "./settle-payout-form";

const TITLES: Record<FinanceScope, string> = {
  all: "All finances",
  prop: "Prop firm finances",
  live: "Live trading finances",
  general: "General expenses",
};

/** What the form or a dialog is working on. Only one is open at a time. */
type Task =
  | { kind: "settle" | "view" | "edit" | "delete" | "payout"; id: string }
  | { kind: "repeat"; reminder: Reminder }
  | null;

export function FinancesView() {
  const { period, accountFilter: chosenFilter, financeScope: scope, financeTab, financeEntry } = useUi("period", "accountFilter", "financeScope", "financeTab", "financeEntry");
  const { accounts, trades, cash, storageAvailable } = useWorkspace();
  /** Finances hold actual money only: a demo account is never a filter here, and a filter left on one reads as All accounts. */
  const realAccounts = accounts.filter((a) => !isDemo(a));
  const demoFilter = accounts.some((a) => a.id === chosenFilter && isDemo(a));
  const accountFilter = demoFilter ? "all" : chosenFilter;
  useEffect(() => {
    if (demoFilter) setUi({ accountFilter: "all" });
  }, [demoFilter]);
  const [message, setMessage] = useState("");
  const [task, setTask] = useState<Task>(null);
  const target = task && "id" in task ? cash.find((r) => r.id === task.id) : undefined;
  const records = cashInScope(inPeriod(cash, period), accounts, accountFilter);
  const summary = financialSummary(records);
  const scopedTrades = forAccounts(inPeriod(trades, period), accountsInScope(accounts, accountFilter));
  const liveTrades = forAccounts(scopedTrades, accountsInScope(accounts, "live"));
  const due = scope === "all" || scope === "general" ? reminders(cashInScope(cash, accounts, accountFilter)) : [];
  const closeEntry = () => setUi({ financeEntry: { ...financeEntry, open: false } });

  /** Opens a form above the ledger. */
  const start = (next: Task) => {
    setMessage("");
    closeEntry();
    setTask(next);
    window.scrollTo(0, 0);
  };
  const done = (text: string) => {
    setTask(null);
    setMessage(text);
  };

  return (
    <>
      <PageHeader
        title="Finances"
        description="Record actual expenses, cash receipts and personal transfers, per account or for the whole business."
        actions={
          <>
            <PageFilters trades={scopedTrades} choices={realAccounts} />
            <Button variant="primary" onClick={() => {
                setTask(null);
                setUi({ financeEntry: { ...financeEntry, open: true } });
              }}>
              <Glyph char="+" /> Add financial record
            </Button>
          </>
        }
      />
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      {financeEntry.open && (
        <FinancialRecordForm accountId={financeEntry.accountId} general={scope === "general"} onSaved={done} onCancel={closeEntry} />
      )}
      {task?.kind === "edit" && target && (
        <FinancialRecordForm key={target.id} record={target} accountId={target.account} onSaved={done} onCancel={() => setTask(null)} />
      )}
      {task?.kind === "repeat" && (
        <FinancialRecordForm
          key={task.reminder.record.id}
          template={{ ...task.reminder.record, due: task.reminder.due }}
          accountId={task.reminder.record.account}
          onSaved={done}
          onCancel={() => setTask(null)}
        />
      )}
      {task?.kind === "settle" && target?.group === "pending" && (
        <SettlePayoutForm key={target.id} payout={target} onSaved={done} onCancel={() => setTask(null)} />
      )}
      {task?.kind === "view" && target && <RecordDetails record={target} onClose={() => setTask(null)} />}
      {task?.kind === "payout" && (
        <PayoutDialog pendingId={task.id} onClose={() => setTask(null)} onRecord={() => start({ kind: "settle", id: task.id })} onSaved={done} />
      )}
      {task?.kind === "delete" && target && <DeleteRecordDialog record={target} onClose={() => setTask(null)} onDeleted={done} />}

      <Tabs
        label="Finance scope"
        items={FINANCE_SCOPES}
        value={scope}
        onChange={(next) => setUi({ financeScope: next, financeTab: FINANCE_TABS[next][0][0] })}
      />
      <SectionTitle title={TITLES[scope]}>
        <small>{`Settled ${reportingCurrency()} · selected period/account`}</small>
      </SectionTitle>
      {scope === "all" && <AllFinanceMetrics summary={summary} />}
      {scope === "prop" && <PropCashMetrics cash={summary.prop} />}
      {scope === "live" && <LiveTradingMetrics funding={summary.live} stats={tradeStats(liveTrades)} />}
      {scope === "general" && <GeneralMetrics summary={summary} potential={deductibilityTotals(records.filter((r) => r.group === "overhead")).deductible} />}
      {summary.excluded > 0 && (
        <Notice className="page-panel">
          {`${plural(summary.excluded, "record")} in another currency ${summary.excluded === 1 ? "is" : "are"} listed below but not part of the ${reportingCurrency()} totals: no exchange rate is saved for ${summary.excluded === 1 ? "its" : "their"} date. These totals are partial.`}
        </Notice>
      )}
      <div className="page-panel">
        <Tabs
          className="my-4"
          label="Financial record type"
          items={FINANCE_TABS[scope]}
          value={financeTab}
          onChange={(tab) => setUi({ financeTab: tab })}
        />
        <Card className="panel">
          <PanelHead title="Financial records" />
          <LedgerTable
            records={ledgerRecords(records.filter((r) => inFinanceScope(r, scope)), financeTab)}
            onSettle={financeTab === "pending" ? (r) => start({ kind: "settle", id: r.id }) : undefined}
            actions={{
              onView: (r) => setTask(r.group === "pending" || r.receiptOf ? { kind: "payout", id: r.receiptOf ?? r.id } : { kind: "view", id: r.id }),
              onEdit: (r) => start({ kind: "edit", id: r.id }),
              onDelete: (r) => setTask({ kind: "delete", id: r.id }),
            }}
          />
        </Card>
      </div>
      {due.length > 0 && <Reminders items={due} onRecord={(reminder) => start({ kind: "repeat", reminder })} />}
      <PageFooter>TradeAxis · Browser-only financial record preview. {storageAvailable ? "" : "Session-only storage."}</PageFooter>
    </>
  );
}

function Reminders({ items, onRecord }: { items: readonly Reminder[]; onRecord: (reminder: Reminder) => void }) {
  const amount = (r: CashRecord) => formatMoney(r.amount, currencyOf(r));
  return (
    <Card className="panel page-panel">
      <PanelHead title="Upcoming recurring expenses" description="Reminders only. Not counted until you record the payment." />
      <DataTable
        rows={items}
        rowKey={({ record }) => record.id}
        empty="No recurring expenses."
        columns={[
          { header: "Due", cell: (r) => <>{r.due} {r.overdue && <Badge label="Overdue" tone="pending" />}</> },
          { header: "Expense", cell: ({ record }) => <><strong>{record.kind}</strong>{record.description && <span className="subcell">{record.description}</span>}</> },
          { header: "Expected amount", numeric: true, cell: ({ record }) => amount(record) },
          {
            header: "Action",
            cell: (reminder) => (
              <Button size="small" aria-label={`Record payment of ${reminder.record.kind}`} onClick={() => onRecord(reminder)}>
                Record payment
              </Button>
            ),
          },
        ]}
      />
    </Card>
  );
}
