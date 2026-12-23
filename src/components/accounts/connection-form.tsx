"use client";

import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { ENVIRONMENTS, STAGE_CHOICES } from "@/lib/accounts/environment";
import { buildManualAccount, LIVE_FEES, PROP_FEES, type ManualAccountInput } from "@/lib/accounts/manual-account";
import { DEMO_TODAY } from "@/lib/dates";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import type { Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { createAccountAction } from "@/server/actions/accounts";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { addAccount, newId, putSaved, putSavedCash, useFirms, useWorkspace } from "@/state/workspace-store";
import { savePlans } from "@/state/trading-saves";
import { checkedStrategies, StrategyChecks } from "./strategy-checks";

type ConnectionType = ManualAccountInput["type"];

/** Records an account manually. It never asks for a password and never contacts a broker. */
export function ConnectionForm({ onSaved, onCancel }: { onSaved: (message: string) => void; onCancel: () => void }) {
  const { accounts, strategies } = useWorkspace();
  const firms = useFirms();
  const [type, setType] = useState<ConnectionType>("prop");
  const [currency, setCurrency] = useState("USD");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const prop = type === "prop";

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const input: ManualAccountInput = {
      type,
      provider: text("connProvider"),
      name: text("connName"),
      login: text("connLogin"),
      server: text("connServer"),
      date: text("connDate"),
      stage: STAGE_CHOICES.find((s) => s === text("connStage")) ?? "Prop Evaluation",
      environment: text("connEnvironment"),
      size: text("connSize"),
      deposit: text("connDeposit"),
      openingBalance: text("connOpening"),
      feeType: text("connFeeType"),
      fee: text("connFee"),
    };
    const result = buildManualAccount(input, accounts, newId);
    if ("error" in result) return setError(result.error);
    if (PERSONAL) return save(input, result.account, checkedStrategies(form), text("connCurrency"));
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

  /**
   * Personal mode: the server saves the account with its manual connection and its initial fee and deposit, all in one transaction.
   * Strategy plans are saved on the server after the account (P2F).
   */
  async function save(input: ManualAccountInput, account: Account, strategyIds: string[], currency: string) {
    setSaving(true);
    setError("");
    const result = await callServer(() =>
      createAccountAction({
        type: account.type,
        environment: account.environment ?? "real",
        stage: account.stage ?? "",
        provider: input.provider,
        label: input.name,
        login: input.login,
        server: input.server,
        status: "Created",
        size: input.type === "prop" ? input.size : "",
        openedOn: input.date,
        openingBalance: input.type === "prop" ? "" : (input.openingBalance ?? ""),
        currency,
      },
      { feeType: input.feeType, fee: input.fee, deposit: input.type === "prop" ? "" : input.deposit },
      ),
    );
    setSaving(false);
    if (!result.ok) return setError(result.error);
    putSaved({ accounts: [result.data.account], firms: result.data.firms });
    putSavedCash(result.data.cash);
    // The account is saved; its plans are saved next. A failed plan save is reported, and the account stays.
    const plans = strategyIds.length ? await savePlans(result.data.account.id, strategyIds) : null;
    setUi({ period: "all" });
    onSaved(
      `Account saved as manual / not connected. ${result.data.cash.length ? "Initial financial records saved. " : ""}${plans && !plans.ok ? `Strategy plans were not saved: ${plans.error} ` : ""}Nothing is synchronized from the broker.`,
    );
  }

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
        {PERSONAL
          ? "Save the account information and actual paid costs. No investor, master or trading password is accepted, and nothing connects to the broker."
          : "Save the account information and actual paid costs. Use sample account identifiers for the preview. No investor or master password is accepted."}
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
          <TextField
            id="connProvider"
            label="Prop firm or broker name"
            required
            placeholder="e.g. Alpha Capital Group"
            maxLength={80}
            list={PERSONAL && prop ? "connFirms" : undefined}
            help={PERSONAL && prop ? "A saved firm with the same name, in any letter case, is used; otherwise the firm is added." : undefined}
          />
          {PERSONAL && (
            <datalist id="connFirms">
              {firms.map((f) => (
                <option key={f.id} value={f.name} />
              ))}
            </datalist>
          )}
          <TextField id="connName" label="Account name / plan" required placeholder="e.g. Alpha Pro 50K" maxLength={80} />
          <TextField id="connLogin" label="MT5 account number" required inputMode="numeric" pattern="[0-9]+" placeholder="Account login number" />
          <TextField id="connServer" label="Exact broker server" required placeholder="Server name from MT5" />
          {PERSONAL ? (
            <Field label="Account currency" htmlFor="connCurrency" help="Denomination of its trades, risk, size and balances. Initial fee and deposit records stay in USD.">
              <NativeSelect id="connCurrency" name="connCurrency" value={currency} onValueChange={setCurrency} options={toOptions(SUPPORTED_CURRENCIES)} />
            </Field>
          ) : (
            <TextField id="connCurrency" label="Currency" defaultValue="USD" disabled help="USD only in this preview." />
          )}
          <Field label="Environment" htmlFor="connEnvironment" help="Demo results stay out of real portfolio totals. A Free Trial is a demo account.">
            <NativeSelect id="connEnvironment" name="connEnvironment" options={ENVIRONMENTS.map(([value, label]) => ({ value, label }))} />
          </Field>
          <TextField id="connDate" label="Setup / payment date" type="date" defaultValue={DEMO_TODAY} required />
          {/* Hidden fields are also disabled, so they keep their value without blocking submission. */}
          <div className="full" hidden={!prop}>
            <div className="v7-form-grid">
              <Field label="Prop account stage" htmlFor="connStage">
                <NativeSelect id="connStage" name="connStage" disabled={!prop} options={toOptions(STAGE_CHOICES)} />
              </Field>
              <TextField id="connSize" label={`Nominal account size (${currency})`} type="number" min="1" step="0.01" placeholder="50000" disabled={!prop} />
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
                help="Personal transfer, not income or trading profit. A demo account takes none."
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
          <TextField
            id="connFee"
            label="Amount actually paid (USD)"
            type="number"
            min="0"
            step="0.01"
            placeholder="149.00"
            help="A Free Trial or other demo account has no real fee: leave it empty."
          />
          <div className="full notice">
            <b>Connection status</b> Manual / not connected. Future read-only sync requires verified connector support; this preview never
            transmits credentials.
          </div>
          <div className="full financial-actions">
            <Button variant="primary" type="submit" disabled={saving}>
              {saving ? "Saving account…" : "Save account and financial records"}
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
