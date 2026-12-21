import { Badge } from "@/components/common/primitives";
import { PERSONAL } from "@/lib/mode";

export interface ReportHeadProps {
  title: string;
  trader: string;
  scopeName: string;
  from: string;
  to: string;
  currency: string;
  /** Line under the title, e.g. the filters in use. */
  filters?: string | null;
}

/** Branding, period and the synthetic-data warning that every report starts with. */
export function ReportHead({ title, trader, scopeName, from, to, currency, filters }: ReportHeadProps) {
  return (
    <>
      <div className="report-head">
        <div>
          <div className="report-brand">AXIS</div>
          <h2>{title}</h2>
          {filters && <p className="report-meta">{filters}</p>}
          <p className="report-meta">{`${trader} · ${scopeName}`}</p>
          <p className="report-meta">{`Reporting period: ${from} to ${to} · ${currency} · Asia/Manila`}</p>
        </div>
        <Badge label="Illustrative report" tone="pending" />
      </div>
      <div className="report-caution">
        {PERSONAL ? "OWNER-ENTERED DATA" : "DEMO / SYNTHETIC DATA"} — not a verified trading record, not proof of actual performance. Past performance does not guarantee future
        results. No broker sync or independent verification has been completed.
      </div>
    </>
  );
}
