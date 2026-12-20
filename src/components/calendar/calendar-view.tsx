"use client";

import { Card } from "@/components/ui/card";
import { Notice, PageFooter, PageHeader } from "@/components/common/primitives";
import { scopeLabel } from "@/lib/finance/scope";
import { useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { ActivityCalendar, CalendarModeButtons } from "./activity-calendar";

export function CalendarView() {
  const { calendarScope } = useUi("calendarScope");
  const { accounts } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Calendar"
        description="Trading P&L and financial cash activity, with separate accounting."
        actions={<CalendarModeButtons />}
      />
      <Notice>
        <b>Scope:</b>
        {` ${scopeLabel(accounts, calendarScope)} · Trading P&L includes both selected prop and live-account closed trades. Cash flow shows settled prop expenses/payouts/refunds separately from personal transfers and overhead. Click any date to view its complete daily overview.`}
      </Notice>
      <Card className="panel pt-4">
        <ActivityCalendar scope={calendarScope} showScopeFilter />
      </Card>
      <PageFooter>TradeAxis · Calendar uses synthetic records only.</PageFooter>
    </>
  );
}
