"use client";

import { SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import { accountCurrency } from "@/lib/finance/fx";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { ACCOUNT_STATUSES, buildAccountEdit } from "@/lib/accounts/edit-account";
import { ENVIRONMENTS, STAGE_CHOICES, stageChoiceOf } from "@/lib/accounts/environment";
import { isProp, type Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { updateAccountAction } from "@/server/actions/accounts";
import { callServer } from "@/state/saved-records";
import { setUi } from "@/state/ui-store";
import { putSaved, updateAccount, useWorkspace } from "@/state/workspace-store";

const RESULT_TEXT = {
  saved: "Account updated.",
  session: "Account updated for this session only; browser storage is unavailable or full.",
};

export function AccountEditForm({ account, onClose }: { account: Account; onClose: () => void }) {
  const { accounts } = useWorkspace();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const prop = isProp(account);
  const observed = account.balance !== null && account.observedAt !== null;

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const result = buildAccountEdit(
      {
        provider: text("editProvider"),
        label: text("editLabel"),
        login: text("editLogin"),
        server: text("editServer"),
        status: text("editStatus"),
        stage: text("editStage"),
        environment: text("editEnvironment"),
        size: text("editSize"),
        openedOn: text("editOpenedOn"),
        ...(!observed && { openingBalance: text("editOpening") }),
      },
      account,
      accounts,
    );
    if ("error" in result) return setError(result.error);
    if (PERSONAL) {
      setSaving(true);
      const { edit } = result;
      const saved = await callServer(() =>
        updateAccountAction(account.id, {
          type: edit.type,
          provider: edit.name,
          label: edit.label,
          login: edit.login,
          server: edit.server,
          status: edit.status,
          environment: edit.environment,
          stage: edit.stage ?? "",
          size: prop ? text("editSize") : "",
          openedOn: text("editOpenedOn"),
          openingBalance: text("editOpening"),
          currency: text("editCurrency"),
        }),
      );
      setSaving(false);
      if (!saved.ok) return setError(saved.error);
      putSaved({ accounts: [saved.data.account], firms: saved.data.firms });
      setUi({ accountNotice: "Account updated." });
      return onClose();
    }
    const outcome = updateAccount(account.id, result.edit);
    if (outcome === "missing") return setError("This account no longer exists. It may have been deleted in another tab.");
    setUi({ accountNotice: RESULT_TEXT[outcome] });
    onClose();
  };

  return (
    <form onSubmit={submit} autoComplete="off" noValidate>
      <p className="mt-0">Changes the account’s details only. Trades, financial records and balances stay as they are.</p>
      <div className="grid gap-3.5">
        <TextField id="editLabel" label="Account name / plan" defaultValue={account.label} required maxLength={80} />
        <TextField id="editProvider" label="Prop firm or broker name" defaultValue={account.name} required maxLength={80} />
        <div className="grid grid-cols-2 items-start gap-3">
          <Field label="Status" htmlFor="editStatus">
            <NativeSelect id="editStatus" name="editStatus" defaultValue={account.status} options={toOptions(ACCOUNT_STATUSES)} />
          </Field>
          {prop ? (
            <Field label="Stage" htmlFor="editStage">
              <NativeSelect id="editStage" name="editStage" defaultValue={stageChoiceOf(account)} options={toOptions(STAGE_CHOICES)} />
            </Field>
          ) : (
            <TextField id="editType" label="Type" defaultValue={account.type} disabled />
          )}
        </div>
        <div className="grid grid-cols-2 items-start gap-3">
          <Field label="Environment" htmlFor="editEnvironment">
            <NativeSelect
              id="editEnvironment"
              name="editEnvironment"
              defaultValue={account.environment ?? "real"}
              options={ENVIRONMENTS.map(([value, label]) => ({ value, label }))}
            />
          </Field>
          <TextField id="editLogin" label="MT5 account number" inputMode="numeric" defaultValue={account.login} required />
        </div>
        <TextField id="editServer" label="Exact broker server" defaultValue={account.server} required maxLength={120} />
        {PERSONAL && (
          <Field label="Account currency" htmlFor="editCurrency" help="Stays once the account has trades or financial records. The reporting currency never changes it.">
            <NativeSelect id="editCurrency" name="editCurrency" defaultValue={accountCurrency(account)} options={toOptions(SUPPORTED_CURRENCIES)} />
          </Field>
        )}
        {prop && (
          <TextField
            id="editSize"
            label={`Nominal account size (${accountCurrency(account)})`}
            inputMode="decimal"
            defaultValue={account.size ?? ""}
            required
            help="Firm allocation, not personal cash."
          />
        )}
        <div className="grid grid-cols-2 items-start gap-3">
          <TextField id="editOpenedOn" label="Opened on (optional)" type="date" defaultValue={account.openedOn ?? ""} />
          <TextField
            id="editOpening"
            label={`Opening balance (${accountCurrency(account)})`}
            inputMode="decimal"
            defaultValue={account.openingBalance?.toFixed(2) ?? ""}
            disabled={observed}
            help={observed ? "Follows from the balance snapshot." : "Before the first recorded trade or transfer."}
          />
        </div>
      </div>
      <div role="alert" className="mt-3 min-h-5 text-xs text-negative">
        {error}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
