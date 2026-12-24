import { Card } from "@/components/ui/card";
import { StatLine } from "@/components/common/primitives";
import { EvidenceImage } from "@/components/common/private-file";
import type { Strategy } from "@/lib/domain/types";
import { isImageData } from "@/lib/files";

const PLAN = [
  ["Instruments", "instruments"],
  ["Timeframe", "timeframe"],
  ["Planned RR", "rr"],
  ["Target method", "target"],
  ["Max trades/day", "maxTrades"],
  ["Risk per trade", "risk"],
  ["Break-even rule", "breakEven"],
  ["Session", "session"],
] as const;

export function StrategyRules({ strategy }: { strategy: Strategy }) {
  const { description, entry, exit, images } = strategy;
  return (
    <>
      <div className="strategy-rules-grid">
        <Card className="panel info-card">
          <h2>Trading plan</h2>
          {PLAN.map(([label, key]) => (
            <StatLine key={key} label={label} value={strategy[key] || "Not set"} />
          ))}
        </Card>
        <Card className="panel info-card">
          <h2>Description & criteria</h2>
          <p className="strategy-rule-text">{description || "No description"}</p>
          <h3>Entry criteria</h3>
          <p className="strategy-rule-text">{entry || "Not set"}</p>
          <h3>Exit criteria</h3>
          <p className="strategy-rule-text">{exit || "Not set"}</p>
        </Card>
      </div>
      <Card className="panel info-card page-panel">
        <h2>Reference images</h2>
        <div className="strategy-images">
          {images
            .filter((i) => i.fileId || isImageData(i.data))
            .map((i, index) => (
              <div key={i.fileId ?? index}>
                <EvidenceImage image={i} alt={i.name} />
                <div className="muted" style={{ fontSize: 11 }}>
                  {i.name}
                </div>
              </div>
            ))}
        </div>
        {!images.length && <p>No reference images uploaded.</p>}
      </Card>
    </>
  );
}
