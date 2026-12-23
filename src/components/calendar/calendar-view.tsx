"use client";

import { Card } from "@/components/ui/card";
import { Notice, PageFooter, PageHeader } from "@/components/common/primitives";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { isDemo } from "@/lib/accounts/environment";
import { accountsInScope, mixesEnvironments, scopeLabel } from "@/lib/finance/scope";
import { useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { EnvironmentSelect } from "@/components/common/filters";
import { ActivityCalendar, CalendarModeButtons } from "./activity-calendar";

export function CalendarView() {
  const { calendarScope, environment } = useUi("calendarScope", "environment");
  const { accounts } = useWorkspace();
  const shown = accountsInScope(accounts, calendarScope, environment);
  return (
    <>
      <PageHeader
        title="Calendar"
        description="Trading P&L and financial cash activity, with separate accounting."
        actions={
          <>
            <EnvironmentSelect label="Calendar environment" />
            <CalendarModeButtons />
          </>
        }
      />
      <Notice>
        <b>Scope:</b>
        {` ${scopeLabel(accounts, calendarScope)} · Trading P&L includes both selected prop and live-account closed trades. Cash flow shows settled prop expenses/payouts/refunds separately from personal transfers and overhead. Click any date to view its complete daily overview.`}
      </Notice>
      <SimulatedNotice simulated={shown.some(isDemo)} mixed={mixesEnvironments(shown)} />
      <Card className="panel pt-4">
        <ActivityCalendar scope={calendarScope} showScopeFilter />
      </Card>
      <PageFooter>TradeAxis · Calendar uses synthetic records only.</PageFooter>
    </>
  );
}
