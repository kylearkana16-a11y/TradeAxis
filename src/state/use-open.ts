"use client";

import { useMemo } from "react";
import type { AccountScope } from "@/lib/domain/types";
import { useIntent, useNavigate } from "./navigation";
import { prepareReport, setUi } from "./ui-store";

/** Current location, so detail pages can return to where they were opened. */
const here = () => encodeURIComponent(window.location.pathname + window.location.search);

/** Keeps a strategy choice in the opened day or month. */
const tagged = (strategyId = "all") => (strategyId === "all" ? "" : `&strategy=${encodeURIComponent(strategyId)}`);

const pages = {
  account: (id: string) => `/accounts/${id}`,
  trade: (id: string) => `/journal/${id}?from=${here()}`,
  day: (date: string, scope: AccountScope, strategyId?: string) => `/calendar/${date}?scope=${scope}${tagged(strategyId)}&from=${here()}`,
  month: (month: string, scope: AccountScope, strategyId?: string) => `/calendar/month/${month}?scope=${scope}${tagged(strategyId)}&from=${here()}`,
  strategy: (id: string, accountId?: string) => `/strategies/${id}${accountId ? `?account=${accountId}` : ""}`,
};

/** Navigation helpers that carry the context a destination needs. */
export function useOpen() {
  const navigate = useNavigate()!;
  const intent = useIntent();
  return useMemo(
    () => ({
      account(id: string) {
        setUi({ accountFilter: "all" });
        navigate(pages.account(id));
      },
      trade: (id: string) => navigate(pages.trade(id)),
      day: (...of: Parameters<typeof pages.day>) => navigate(pages.day(...of)),
      month: (...of: Parameters<typeof pages.month>) => navigate(pages.month(...of)),
      strategy(id: string, accountId?: string) {
        setUi({ strategyNotice: null });
        navigate(pages.strategy(id, accountId));
      },
      financeEntry(accountId: string) {
        setUi({ financeEntry: { open: true, accountId } });
        navigate("/finances");
      },
      report(scope: AccountScope, strategyId?: string) {
        prepareReport(scope, strategyId);
        navigate("/reports");
      },
      /** Prefetches the same pages when the reader is about to open them. Spread on the element that does. */
      intent: {
        account: (id: string) => intent(() => pages.account(id)),
        trade: (id: string) => intent(() => pages.trade(id)),
        day: (...of: Parameters<typeof pages.day>) => intent(() => pages.day(...of)),
        month: (...of: Parameters<typeof pages.month>) => intent(() => pages.month(...of)),
        strategy: (id: string, accountId?: string) => intent(() => pages.strategy(id, accountId)),
      },
    }),
    [navigate, intent],
  );
}

/** Accepts only in-app paths, so a crafted `from` value cannot redirect elsewhere. */
export const safeReturnPath = (from: string | null, fallback: string) =>
  from && /^\/(?![/\\])/.test(from) ? from : fallback;
