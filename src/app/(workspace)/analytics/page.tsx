import { AnalyticsView } from "@/components/analytics/analytics-view";

/** The open section comes from `?tab=`, so the page renders per request. */
export const dynamic = "force-dynamic";

export default function AnalyticsPage() {
  return <AnalyticsView />;
}
