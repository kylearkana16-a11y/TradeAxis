"use client";

import { PageFooter } from "@/components/common/primitives";
import { useWorkspace } from "@/state/workspace-store";

export function StrategyIcon({ name }: { name: string }) {
  return <div className="strategy-icon">{name.slice(0, 3).toUpperCase()}</div>;
}

export function StrategyFooter() {
  const { storageAvailable } = useWorkspace();
  return (
    <PageFooter>
      {`TradeAxis · Synthetic trade data and browser-local strategy assignments.${storageAvailable ? "" : " Session-only storage."}`}
    </PageFooter>
  );
}
