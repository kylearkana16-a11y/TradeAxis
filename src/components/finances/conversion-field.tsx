"use client";

import { useMemo, useState } from "react";
import { DetailPair } from "@/components/common/primitives";
import { TextField } from "@/components/ui/field";
import { isValidIsoDate } from "@/lib/dates";
import { convertAmount, formatRate, parseRate } from "@/lib/finance/currency";
import { rateBook, resolveRate } from "@/lib/finance/fx";
import { formatMoney } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { useWorkspace } from "@/state/workspace-store";

interface ConversionFieldProps {
  /** Transaction currency chosen in the form. */
  currency: string;
  /** Amount as typed. */
  amount: string;
  /** Recognition date as typed: its rate applies. */
  date: string;
  /** The record's own locked rate, while its currency and date are unchanged. */
  lockedRateId?: string;
}

/**
 * P2G-R reusable conversion field. Same currency: nothing to enter (rate 1). A saved rate for the record's date is used automatically
 * and shown with its source. Without one, the owner may enter the rate of that day (saved to the rate catalog with its source) or leave
 * it empty: the original record is saved unconverted and flagged, never blocked and never counted as zero.
 */
export function ConversionField({ currency, amount, date, lockedRateId }: ConversionFieldProps) {
  const { reportingCurrency, rates } = useWorkspace();
  const book = useMemo(() => rateBook(rates), [rates]);
  const [typed, setTyped] = useState("");
  if (currency === reportingCurrency) return null;
  const value = /^\d+(\.\d{1,2})?$/.test(amount.trim()) ? Number(amount) : null;
  const found = isValidIsoDate(date) ? resolveRate(book, currency, reportingCurrency, date, lockedRateId) : null;
  const preview = (rate: string, inverse = false) => (value === null ? "—" : formatMoney(convertAmount(value, rate, reportingCurrency, inverse), reportingCurrency));
  if (found) {
    const { rate, inverse, locked } = found;
    const pair = inverse ? `1 ${reportingCurrency} = ${formatRate(rate.rate)} ${currency} (used inverted)` : `1 ${currency} = ${formatRate(rate.rate)} ${reportingCurrency}`;
    return (
      <div className="full">
        <DetailPair label={`Exchange rate for ${date}`} value={`${pair} · ${rate.source}${locked ? " · locked when saved" : ""}`} />
        <DetailPair label={`Reporting-currency equivalent (${reportingCurrency})`} value={preview(rate.rate, inverse)} />
      </div>
    );
  }
  const exact = typed ? parseRate(typed) : null;
  return (
    <>
      <TextField
        id="fxRate"
        label={`Exchange rate for ${isValidIsoDate(date) ? date : "this date"} (optional)`}
        inputMode="decimal"
        placeholder={`1 ${currency} = ? ${reportingCurrency}`}
        disabled={!PERSONAL}
        onChange={(e) => setTyped(e.currentTarget.value.trim())}
        aria-invalid={Boolean(typed && !exact) || undefined}
        help={
          typed && !exact
            ? "Enter a rate above zero, with up to 10 decimals."
            : `No ${currency}→${reportingCurrency} rate is saved for this date. Leave empty to save the original amount unconverted; add the rate later in Settings.`
        }
      />
      <TextField id="fxSource" label="Rate source" maxLength={120} placeholder="Bank statement, card statement" disabled={!PERSONAL || !exact} />
      <div className="full">
        <DetailPair label={`Reporting-currency equivalent (${reportingCurrency})`} value={exact ? preview(exact) : "N/A · not converted"} />
      </div>
    </>
  );
}
