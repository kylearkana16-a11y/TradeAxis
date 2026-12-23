import { accountLabel } from "@/components/common/filters";
import { isDemo } from "@/lib/accounts/environment";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { recordYears } from "@/lib/analytics/monthly";
import type { Account, CashRecord, EnvironmentScope, Strategy, Trade } from "@/lib/domain/types";
import { deductibilityOptions } from "@/lib/finance/general";
import { reportingCurrency } from "@/lib/finance/reporting";
import { firmNames } from "@/lib/finance/scope";
import { financeScopeOf, GROUP_NAMES, inReport, isTradingReport, periodOf, rangeOf, REPORT_FILTERS, REPORT_TYPES, type ReportFilter, type ReportType } from "@/lib/report-builder";
import type { ReportSettings } from "@/lib/reports";
import { updateReport } from "@/state/ui-store";

const SCOPES = [
  { value: "all", label: "All accounts" },
  { value: "prop", label: "Prop firm accounts" },
  { value: "live", label: "Live trading accounts" },
];
const ACCOUNT_TYPES = ["Prop Funded", "Prop Evaluation", "Personal Live"];
const ENVIRONMENTS = [
  { value: "real", label: "Real accounts" },
  { value: "demo", label: "Demo accounts" },
  { value: "all", label: "Real and demo" },
];
/** How a trading report names its environment. Real, the default, needs no line. */
const ENVIRONMENT_TEXT: Record<string, string> = {
  demo: "Environment: Demo accounts · Simulated results",
  all: "Environment: Real and demo · Mixed results, simulated ones included; capital and returns are not combined",
};
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 1).toLocaleString("en-US", { month: "long" }));
const FILTER_LABELS: Record<ReportFilter, string> = {
  strategyId: "Strategy filter",
  firm: "Prop firm",
  accountType: "Account type",
  category: "Expense category",
  group: "Transaction type",
  status: "Payment status",
  deductibility: "Deductibility",
  currency: "Currency",
};

type Options = { value: string; label: string }[];
const named = (values: readonly string[]): Options => values.map((value) => ({ value, label: value }));
const withAll = (label: string, options: Options): Options => [{ value: "all", label }, ...options];
const unique = (values: string[]) => [...new Set(values)].sort();

interface ReportFiltersProps {
  settings: ReportSettings;
  data: { accounts: readonly Account[]; strategies: readonly Strategy[]; cash: readonly CashRecord[]; trades: readonly Trade[] };
}

/** Type, period and the filters that the chosen report supports. */
export function ReportFilters({ settings, data }: ReportFiltersProps) {
  const { type } = settings;
  const records = data.cash.filter((r) => inReport(type, r));
  const { year, month } = periodOf(settings);
  const recorded = recordYears([...data.trades, ...data.cash]);
  const years = [...new Set([...recorded, ...(year === null ? [] : [year])])].map(String);
  const groups = unique(records.map((r) => r.group)) as (keyof typeof GROUP_NAMES)[];
  /** Financial reports hold actual money only, so they offer real accounts; trading reports keep demo accounts. */
  const choices = isTradingReport(type) ? data.accounts : data.accounts.filter((a) => !isDemo(a));
  const options: Record<ReportFilter, Options> = {
    strategyId: withAll("All strategies", data.strategies.map((s) => ({ value: s.id, label: s.name }))),
    firm: withAll("All prop firms", named(firmNames(choices))),
    accountType: withAll("All account types", named(ACCOUNT_TYPES)),
    category: withAll("All categories", named(unique(records.map((r) => r.kind)))),
    group: withAll("All transaction types", groups.map((value) => ({ value, label: GROUP_NAMES[value] }))),
    status: withAll("All statuses", named(unique(records.map((r) => r.status)))),
    deductibility: withAll("All reviews", deductibilityOptions),
    // P2G-R: financial reports are in the reporting currency; other currencies are converted, or disclosed when a rate is missing.
    currency: named([reportingCurrency()]),
  };
  return (
    <>
      <Field label="Report type" htmlFor="reportType">
        <NativeSelect
          id="reportType"
          value={type}
          options={Object.entries(REPORT_TYPES).map(([value, label]) => ({ value, label }))}
          // The choices of these filters depend on the report, so a hidden leftover could empty the next one.
          onValueChange={(next) => updateReport({ type: next as ReportType, category: "all", group: "all", status: "all" })}
        />
      </Field>
      <Field label="Year" htmlFor="reportYear">
        <NativeSelect
          id="reportYear"
          value={year === null ? "" : String(year)}
          options={[...(year === null ? [{ value: "", label: "Custom dates" }] : []), ...named(years)]}
          onValueChange={(value) => value && updateReport(rangeOf(Number(value), month))}
        />
      </Field>
      <Field label="Month" htmlFor="reportMonth">
        <NativeSelect
          id="reportMonth"
          disabled={year === null}
          value={month === null ? "" : String(month)}
          options={[{ value: "", label: year === null ? "Custom dates" : "Whole year" }, ...MONTHS.map((label, i) => ({ value: String(i), label }))]}
          onValueChange={(value) => year !== null && updateReport(rangeOf(year, value === "" ? null : Number(value)))}
        />
      </Field>
      <Field label="Accounts" htmlFor="reportScope">
        <NativeSelect
          id="reportScope"
          value={isTradingReport(type) ? settings.scope : financeScopeOf(data.accounts, settings.scope)}
          options={[...SCOPES, ...choices.map((a) => ({ value: a.id, label: accountLabel(a) }))]}
          onValueChange={(scope) => updateReport({ scope })}
        />
      </Field>
      <Field label="From" htmlFor="reportFrom">
        <Input id="reportFrom" type="date" value={settings.from} onChange={(e) => updateReport({ from: e.target.value })} />
      </Field>
      <Field label="To" htmlFor="reportTo">
        <Input id="reportTo" type="date" value={settings.to} onChange={(e) => updateReport({ to: e.target.value })} />
      </Field>
      {isTradingReport(type) && data.accounts.some(isDemo) && (
        <Field label="Environment" htmlFor="reportEnvironment">
          <NativeSelect
            id="reportEnvironment"
            value={settings.environment ?? "real"}
            options={ENVIRONMENTS}
            onValueChange={(value) => updateReport({ environment: value as EnvironmentScope })}
          />
        </Field>
      )}
      {REPORT_FILTERS[type].map((key) => (
        <Field key={key} label={FILTER_LABELS[key]} htmlFor={`report-${key}`}>
          <NativeSelect id={`report-${key}`} value={settings[key]} options={options[key]} onValueChange={(value) => updateReport({ [key]: value })} />
        </Field>
      ))}
    </>
  );
}

/** Filters in use, as one line for the report itself. */
export function filterText(settings: ReportSettings, strategies: readonly Strategy[]): string | null {
  const used = REPORT_FILTERS[settings.type].flatMap((key) => {
    const value = settings[key];
    if (key === "currency" || value === "all") return [];
    const name =
      key === "strategyId" ? strategies.find((s) => s.id === value)?.name
      : key === "group" ? GROUP_NAMES[value as keyof typeof GROUP_NAMES]
      : key === "deductibility" ? deductibilityOptions.find((o) => o.value === value)?.label
      : value;
    return [`${key === "strategyId" ? "Strategy" : FILTER_LABELS[key]}: ${name ?? value}`];
  });
  const environment = isTradingReport(settings.type) ? ENVIRONMENT_TEXT[settings.environment ?? "real"] : undefined;
  if (environment) used.push(environment);
  return used.length ? `${used.join(" · ")}${isTradingReport(settings.type) && settings.strategyId !== "all" ? " · Only primary-tagged trades" : ""}` : null;
}
