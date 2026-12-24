"use client";

import { Card } from "@/components/ui/card";
import { PageFooter, PageHeader } from "@/components/common/primitives";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { accountOptions, EnvironmentSelect } from "@/components/common/filters";
import { NativeSelect } from "@/components/ui/native-select";
import { isDemo } from "@/lib/accounts/environment";
import { accountChoices, accountsInScope, mixesEnvironments } from "@/lib/finance/scope";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { ActivityCalendar, CalendarModeButtons } from "./activity-calendar";

const GROUPS = new Set(["all", "prop", "live"]);

/**
 * P2I-R2: every filter sits in the page header. The account list follows the environment (Real, Demo or All); a demo scope shows
 * trading P&L only, because demo money is virtual.
 */
export function CalendarView() {
  const { calendarScope, environment } = useUi("calendarScope", "environment");
  const { accounts } = useWorkspace();
  const choices = accountChoices(accounts, "all", environment);
  const scope = GROUPS.has(calendarScope) || choices.some((a) => a.id === calendarScope) ? calendarScope : "all";
  const shown = accountsInScope(accounts, scope, environment);
  const demo = environment === "demo" || (!GROUPS.has(scope) && shown.length > 0 && shown.every(isDemo));
  return (
    <>
      <PageHeader
        title="Calendar"
        description="Trading P&L and financial cash activity, with separate accounting."
        actions={
          <>
            <EnvironmentSelect label="Calendar environment" />
            <NativeSelect
              aria-label="Calendar account scope"
              value={scope}
              onValueChange={(v) => setUi({ calendarScope: v })}
              options={[
                { value: "all", label: "All accounts" },
                { value: "prop", label: "Prop firm accounts" },
                { value: "live", label: "Live trading accounts" },
                ...accountOptions(choices),
              ]}
            />
            {!demo && <CalendarModeButtons />}
          </>
        }
      />
      <SimulatedNotice simulated={mixesEnvironments(shown)} mixed={mixesEnvironments(shown)} />
      <Card className="panel pt-4">
        <ActivityCalendar scope={scope} tradingOnly={demo} />
      </Card>
      <PageFooter>TradeAxis · Calendar uses synthetic records only.</PageFooter>
    </>
  );
}
