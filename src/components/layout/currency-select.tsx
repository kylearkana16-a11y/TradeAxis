"use client";

import { useState } from "react";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import type { FxStatus } from "@/lib/domain/types";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import { PERSONAL } from "@/lib/mode";
import { refreshRatesAction, setReportingCurrencyAction } from "@/server/actions/currency";
import { callServer } from "@/state/saved-records";
import { putRefreshedRates, putReportingCurrency, useWorkspace } from "@/state/workspace-store";

const CODES = toOptions(SUPPORTED_CURRENCIES);

/** Rate source and last update, for the selector's tooltip. Deterministic text (UTC), so server and browser render the same. */
export function fxSummary(fx: FxStatus | null): string {
  if (!fx) return "Exchange rates: saved rates only.";
  const updated = fx.lastFetchedAt ? `updated ${fx.lastFetchedAt.slice(0, 16).replace("T", " ")} UTC` : "no rate fetched yet";
  const state = fx.failed ? " · provider unavailable, older saved rates may be shown as stale" : fx.missing ? ` · ${fx.missing} day(s) without a rate` : "";
  return `Exchange rates: ${fx.enabled ? fx.provider : "automatic rates off"} · ${updated}${state}`;
}

/**
 * P2I-R2: the one display currency of every page, saved in the workspace settings. Changing it fetches any missing rates on the server;
 * original amounts and currencies never change.
 */
export function CurrencySelect() {
  const { reportingCurrency, fx } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function change(code: string) {
    if (busy || code === reportingCurrency) return;
    setError("");
    if (!PERSONAL) return putReportingCurrency(code);
    setBusy(true);
    const saved = await callServer(() => setReportingCurrencyAction(code));
    if (!saved.ok) {
      setBusy(false);
      return setError(saved.error);
    }
    putReportingCurrency(saved.data.reportingCurrency);
    const refreshed = await callServer(() => refreshRatesAction());
    setBusy(false);
    if (refreshed.ok) putRefreshedRates(refreshed.data.rates, refreshed.data.fx, refreshed.data.transientRates);
    else setError(refreshed.error);
  }

  const summary = error || fxSummary(fx);
  return (
    <div className="currency-select" title={summary}>
      <NativeSelect aria-label="Display currency" className="h-8 text-xs" value={reportingCurrency} options={CODES} disabled={busy} onValueChange={change} />
      {(fx?.failed || error) && (
        <span className="currency-stale" role="status">
          {error ? "Not saved" : "Stale"}
        </span>
      )}
    </div>
  );
}
