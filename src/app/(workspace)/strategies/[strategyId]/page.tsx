import { StrategyDetailView } from "@/components/strategies/strategy-detail-view";

export default async function StrategyPage({ params }: { params: Promise<{ strategyId: string }> }) {
  const { strategyId } = await params;
  return <StrategyDetailView key={strategyId} strategyId={strategyId} />;
}
