"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { buildManualAccount, LIVE_FEES, PROP_FEES, type ManualAccountInput } from "@/lib/accounts/manual-account";
import { DEMO_TODAY } from "@/lib/dates";
import { setUi } from "@/state/ui-store";
import { addAccount, newId, useWorkspace } from "@/state/workspace-store";
import { checkedStrategies, StrategyChecks } from "./strategy-checks";

type ConnectionType = ManualAccountInput["type"];

/** Records an account manually. It never asks for a password and never contacts a broker. */
export function ConnectionForm({ onSaved, onCancel }: { onSaved: (message: string) => void; onCancel: () => void }) {
  const { accounts, strategies } = useWorkspace();
  const [type, setType] = useState<ConnectionType>("prop");
  const [error, setError] = useState("");
  const prop = type === "prop";

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const result = buildManualAccount(
      {
        type,
        provider: text("connProvider"),
        name: text("connName"),
        login: text("connLogin"),
        server: text("connServer"),
        date: text("connDate"),
        stage: text("connStage") === "Prop Funded" ? "Prop Funded" : "Prop Evaluation",
        size: text("connSize"),
        deposit: text("connDeposit"),
        openingBalance: text("connOpening"),
        feeType: text("connFeeType"),
        fee: text("connFee"),
      },
      accounts,
      newId,
    );
    if ("error" in result) return setError(result.error);
    const stored = addAccount(result.account, result.records, checkedStrategies(form));
    // Show the new records even when they are dated outside the current period.
    setUi({ period: "all" });
    onSaved(
      [
        "Account saved as manual / not connected.",
        result.records.length ? "Initial financial records recorded." : "",
        stored ? "Saved in this browser." : "Storage full/unavailable; session only.",
      ]
        .filter(Boolean)
        .join(" "),
    );
  };

  return (
    <Card className="panel form-block">
      <div className="conn-progress">
        <span className="current">1 · Account details</span>
        <span>›</span>
        <span>2 · Initial financial records</span>
        <span>›</span>
        <span>3 · Read-only sync (future)</span>
      </div>
      <h2>Add trading account</h2>
      <p>
        Save the account information and actual paid costs. Use sample account identifiers for the preview. No investor or master password is
        accepted.
      </p>
      <form onSubmit={submit} autoComplete="off">
        <div className="v7-form-grid">
          <Field label="Account type" htmlFor="connType">
            <NativeSelect
              id="connType"
              value={type}
              options={[
                { value: "prop", label: "Prop firm" },
                { value: "live", label: "Personal live" },
              ]}
              onValueChange={(v) => setType(v as ConnectionType)}
            />
          </Field>
          <Field label="Platform" htmlFor="connPlatform">
            <NativeSelect id="connPlatform" options={toOptions(["MetaTrader 5"])} />
          </Field>
          <TextField id="connProvider" label="Prop firm or broker name" required placeholder="e.g. Alpha Capital Group" maxLength={80} />
          <TextField id="connName" label="Account name / plan" required placeholder="e.g. Alpha Pro 50K" maxLength={80} />
          <TextField id="connLogin" label="MT5 account number" required inputMode="numeric" pattern="[0-9]+" placeholder="Account login number" />
          <TextField id="connServer" label="Exact broker server" required placeholder="Server name from MT5" />
          <TextField id="connCurrency" label="Currency" defaultValue="USD" disabled help="USD only in this preview." />
          <TextField id="connDate" label="Setup / payment date" type="date" defaultValue={DEMO_TODAY} required />
          {/* Hidden fields are also disabled, so they keep their value without blocking submission. */}
          <div className="full" hidden={!prop}>
            <div className="v7-form-grid">
              <Field label="Prop account stage" htmlFor="connStage">
                <NativeSelect id="connStage" name="connStage" disabled={!prop} options={toOptions(["Prop Evaluation", "Prop Funded"])} />
              </Field>
              <TextField id="connSize" label="Nominal account size (USD)" type="number" min="1" step="0.01" placeholder="50000" disabled={!prop} />
            </div>
          </div>
          <div className="full" hidden={prop}>
            <div className="v7-form-grid">
              <TextField
                id="connOpening"
                label="Balance before this deposit (USD, optional)"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                disabled={prop}
                help="Enter 0 for a new account. Growth and balance start from it."
              />
              <TextField
                id="connDeposit"
                label="Actual initial broker deposit (USD, optional)"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                disabled={prop}
                help="Personal transfer, not income or trading profit."
              />
            </div>
          </div>
          <div className="profile-field full form-divider">
            <h3>Assign strategies</h3>
            <p>Select one or more planned trading strategies. You can edit assignments afterward.</p>
            <StrategyChecks strategies={strategies} />
          </div>
          <div className="profile-field full form-divider">
            <h3>Initial paid expense</h3>
            <p>Optional. Enter the actual amount paid, not nominal account size. More expenses can be added later.</p>
          </div>
          <Field label="Expense category" htmlFor="connFeeType">
            <NativeSelect key={type} id="connFeeType" name="connFeeType" options={toOptions(prop ? PROP_FEES : LIVE_FEES)} />
          </Field>
          <TextField id="connFee" label="Amount actually paid (USD)" type="number" min="0" step="0.01" placeholder="149.00" />
          <div className="full notice">
            <b>Connection status</b> Manual / not connected. Future read-only sync requires verified connector support; this preview never
            transmits credentials.
          </div>
          <div className="full financial-actions">
            <Button variant="primary" type="submit">
              Save account and financial records
            </Button>
            <Button onClick={onCancel}>Cancel</Button>
          </div>
          <span className="profile-status full" role="alert">
            {error}
          </span>
        </div>
      </form>
    </Card>
  );
}
