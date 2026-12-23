"use client";

import { useState } from "react";
import { PerformanceChart } from "@/components/charts/performance-chart";
import { Badge } from "@/components/common/primitives";
import type { ChartMetric } from "@/lib/analytics/series";
import { ACCOUNT_CHARTS, type AccountData } from "@/lib/finance/account";
import { AccountInformation } from "./account-information";
import { PERSONAL } from "@/lib/mode";

export function AccountPerformance({ data }: { data: AccountData }) {
  const [metric, setMetric] = useState<ChartMetric>("profit");
  return (
    <>
      <PerformanceChart
        title="Account performance"
        label="Account performance"
        metrics={ACCOUNT_CHARTS}
        series={data.chart(metric)}
        onMetricChange={setMetric}
        aside={<Badge label={PERSONAL ? "Saved records" : "Sample"} tone="neutral" />}
      />
      <AccountInformation data={data} />
    </>
  );
}
