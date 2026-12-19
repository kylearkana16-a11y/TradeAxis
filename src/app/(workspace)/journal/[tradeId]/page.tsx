import { TradeDetailView } from "@/components/journal/trade-detail-view";

export default async function TradePage({ params }: { params: Promise<{ tradeId: string }> }) {
  const { tradeId } = await params;
  return <TradeDetailView key={tradeId} tradeId={tradeId} />;
}
