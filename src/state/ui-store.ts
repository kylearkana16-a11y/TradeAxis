import { DEMO_ALL_TIME_START, DEMO_MONTH_START, DEMO_TODAY, DEMO_WEEK_START, setToday, shiftMonth } from "@/lib/dates";
import type { AccountScope, EnvironmentScope, Period } from "@/lib/domain/types";
import type { ExplorerView } from "@/lib/analytics/explorer";
import type { BreakdownKind } from "@/lib/analytics/breakdown";
import type { ChartMetric } from "@/lib/analytics/series";
import type { FinanceType } from "@/lib/finance/overview";
import type { FinanceScope, FinanceTab } from "@/lib/finance/records";
import type { ReportSettings } from "@/lib/reports";
import { createStore } from "./create-store";

export type Theme = "light" | "dark";
export type CalendarMode = "trading" | "cash" | "both";
/** How calendars show trading results. Cash flow is always in dollars. */
export const RESULT_DISPLAYS = ["usd", "r", "both", "gain"] as const;
export type ResultDisplay = (typeof RESULT_DISPLAYS)[number];

export interface UiState {
  theme: Theme;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  period: Period;
  /** Trading environment of group scopes. Starts at "real" on every visit; cash flow is always real only. */
  environment: EnvironmentScope;
  accountFilter: string;
  analyticsInstrument: string;
  /** "all", "unassigned" or a strategy id. */
  analyticsStrategy: string;
  /** Visible calendar month, zero-based. */
  month: number;
  year: number;
  calendarMode: CalendarMode;
  resultDisplay: ResultDisplay;
  calendarScope: AccountScope;
  /** Filters of each trade list, by list id. */
  explorers: Record<string, ExplorerView>;
  overviewType: FinanceType;
  overviewAccount: string;
  /** Account of the compact live section; "" = the first one the filters allow. */
  liveAccount: string;
  /** "all", "unassigned" or a strategy id. */
  overviewStrategy: string;
  overviewChart: ChartMetric;
  overviewBreakdown: BreakdownKind;
  accountTab: "all" | "prop" | "live" | "archived";
  financeScope: FinanceScope;
  financeTab: FinanceTab;
  financeEntry: { open: boolean; accountId: string };
  /** Visible strategy calendar month, independent of the main calendar. */
  strategyMonth: { year: number; month: number };
  strategyNotice: { strategyId: string; text: string } | null;
  /** Result of the last account edit or deletion. */
  accountNotice: string;
  report: ReportSettings;
}

/** View state that survives navigation between pages. Contains no financial records. */
const initial: UiState = {
  theme: "dark",
  sidebarCollapsed: false,
  mobileNavOpen: false,
  period: "month",
  environment: "real",
  accountFilter: "all",
  analyticsInstrument: "all",
  analyticsStrategy: "all",
  month: 11,
  year: 2026,
  calendarMode: "trading",
  resultDisplay: "usd",
  calendarScope: "all",
  explorers: {},
  overviewType: "all",
  overviewAccount: "all",
  liveAccount: "",
  overviewStrategy: "all",
  overviewChart: "profit",
  overviewBreakdown: "profit",
  accountTab: "all",
  financeScope: "all",
  financeTab: "all",
  financeEntry: { open: false, accountId: "" },
  strategyMonth: { year: 2026, month: 11 },
  strategyNotice: null,
  accountNotice: "",
  report: {
    type: "portfolio",
    scope: "all",
    from: DEMO_MONTH_START,
    to: DEMO_TODAY,
    strategyId: "all",
    firm: "all",
    accountType: "all",
    category: "all",
    group: "all",
    status: "all",
    deductibility: "all",
    currency: "USD",
    maskLogins: true,
    includeTrades: false,
    includeCertificates: false,
  },
};
const store = createStore(initial);

/**
 * Personal mode: moves the starting views to the current day. Runs before the first draw on both sides. Only the starting state
 * changes, so a later day never moves a calendar the owner is reading.
 */
export function startClock(today: string) {
  if (today === DEMO_TODAY) return;
  setToday(today);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  Object.assign(initial, { year, month, strategyMonth: { year, month }, report: { ...initial.report, from: DEMO_MONTH_START, to: today } });
}

/** Names the view state a component shows; changes to anything else do not render it. */
export const useUi = store.usePick;
export const setUi = store.set;

const THEME_KEY = "tradeaxis.theme";
const RESULT_DISPLAY_KEY = "tradeaxis.calendar-result";
const FINANCE_TYPE_KEY = "tradeaxis.finance-type";
const SIDEBAR_KEY = "tradeaxis.sidebar-collapsed";
const SIGNED_OUT_KEY = "tradeaxis.demo-signed-out";

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the preference lasts for this session only.
  }
}

/** Mirrors theme and sidebar state onto <html>, where the stylesheet reads them. */
function applyPreferences(patch: Partial<Pick<UiState, "theme" | "sidebarCollapsed">>) {
  setUi(patch);
  const { theme, sidebarCollapsed } = store.get();
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("axis-collapsed", sidebarCollapsed);
}

export function hydratePreferences() {
  try {
    const display = RESULT_DISPLAYS.find((d) => d === localStorage.getItem(RESULT_DISPLAY_KEY));
    if (display) setUi({ resultDisplay: display });
    const financeType = localStorage.getItem(FINANCE_TYPE_KEY);
    if (financeType === "prop" || financeType === "live") setUi({ overviewType: financeType });
    applyPreferences({
      theme: localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark",
      sidebarCollapsed: localStorage.getItem(SIDEBAR_KEY) === "true",
    });
  } catch {
    // Storage unavailable: keep defaults.
  }
}

let themeFade: number | undefined;
export function setTheme(theme: Theme) {
  remember(THEME_KEY, theme);
  // Colours ease for a moment (motion.css). The class is there only during a switch, so nothing else on the page slows down.
  document.documentElement.classList.add("theme-fade");
  window.clearTimeout(themeFade);
  themeFade = window.setTimeout(() => document.documentElement.classList.remove("theme-fade"), 260);
  applyPreferences({ theme });
}

export const toggleTheme = () => setTheme(store.get().theme === "dark" ? "light" : "dark");

export function setResultDisplay(resultDisplay: ResultDisplay) {
  remember(RESULT_DISPLAY_KEY, resultDisplay);
  setUi({ resultDisplay });
}

/** Saved choice of the Overview finance section. Accounts follow the type, so their filter starts over. */
export function setFinanceType(overviewType: FinanceType) {
  remember(FINANCE_TYPE_KEY, overviewType);
  setUi({ overviewType, overviewAccount: "all", accountFilter: "all" });
}

export function toggleSidebarCollapsed() {
  const sidebarCollapsed = !store.get().sidebarCollapsed;
  remember(SIDEBAR_KEY, String(sidebarCollapsed));
  applyPreferences({ sidebarCollapsed });
}

/**
 * Demo sign-out only: there is no account, session or credential behind it. It hides the workspace in this
 * browser until the owner returns, and keeps every saved record.
 */
export function setDemoSignedOut(signedOut: boolean) {
  remember(SIGNED_OUT_KEY, String(signedOut));
  document.documentElement.classList.toggle("axis-signed-out", signedOut);
}

/** The preferences script in layout.tsx restores this class before first paint. */
export const isDemoSignedOut = () => document.documentElement.classList.contains("axis-signed-out");

export const moveMonth = (delta: number) => setUi((s) => shiftMonth(s.year, s.month, delta));

export const moveStrategyMonth = (delta: number) =>
  setUi((s) => ({ strategyMonth: shiftMonth(s.strategyMonth.year, s.strategyMonth.month, delta) }));

export const updateReport = (patch: Partial<ReportSettings>) => setUi((s) => ({ report: { ...s.report, ...patch } }));

/** Resets every view that still points at a deleted account. */
export const forgetAccount = (id: string) =>
  setUi((s) => ({
    accountFilter: s.accountFilter === id ? "all" : s.accountFilter,
    overviewAccount: s.overviewAccount === id ? "all" : s.overviewAccount,
    calendarScope: s.calendarScope === id ? "all" : s.calendarScope,
    financeEntry: s.financeEntry.accountId === id ? { open: false, accountId: "" } : s.financeEntry,
    report: { ...s.report, firm: "all", scope: s.report.scope === id ? "all" : s.report.scope },
  }));

/** Points the report builder at the scope and period the owner is currently viewing. */
export function prepareReport(scope: AccountScope, strategyId = "all") {
  const starts: Record<Period, string> = { month: DEMO_MONTH_START, week: DEMO_WEEK_START, all: DEMO_ALL_TIME_START };
  updateReport({ type: "portfolio", firm: "all", accountType: "all", scope, strategyId, from: starts[store.get().period], to: DEMO_TODAY });
}
