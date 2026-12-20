"use client";

import { useRouter } from "next/navigation";
import { useMemo } from "react";
import type { AccountScope } from "@/lib/domain/types";
import { prepareReport, setUi } from "./ui-store";

/** Current location, so detail pages can return to where they were opened. */
const here = () => encodeURIComponent(window.location.pathname + window.location.search);

/** Keeps a strategy choice in the opened day or month. */
const tagged = (strategyId = "all") => (strategyId === "all" ? "" : `&strategy=${encodeURIComponent(strategyId)}`);

/** Navigation helpers that carry the context a destination needs. */
export function useOpen() {
  const router = useRouter();
  return useMemo(
    () => ({
      account(id: string) {
        setUi({ accountFilter: "all" });
        router.push(`/accounts/${id}`);
      },
      trade: (id: string) => router.push(`/journal/${id}?from=${here()}`),
      day: (date: string, scope: AccountScope, strategyId?: string) => router.push(`/calendar/${date}?scope=${scope}${tagged(strategyId)}&from=${here()}`),
      month: (month: string, scope: AccountScope, strategyId?: string) =>
        router.push(`/calendar/month/${month}?scope=${scope}${tagged(strategyId)}&from=${here()}`),
      strategy(id: string, accountId?: string) {
        setUi({ strategyNotice: null });
        router.push(`/strategies/${id}${accountId ? `?account=${accountId}` : ""}`);
      },
      financeEntry(accountId: string) {
        setUi({ financeEntry: { open: true, accountId } });
        router.push("/finances");
      },
      report(scope: AccountScope, strategyId?: string) {
        prepareReport(scope, strategyId);
        router.push("/reports");
      },
    }),
    [router],
  );
}

/** Accepts only in-app paths, so a crafted `from` value cannot redirect elsewhere. */
export const safeReturnPath = (from: string | null, fallback: string) =>
  from && /^\/(?![/\\])/.test(from) ? from : fallback;
