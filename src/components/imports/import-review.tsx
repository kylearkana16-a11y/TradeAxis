"use client";

import { SideBadge } from "@/components/common/side-badge";
import { Checkbox } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { DataTable, type Column } from "@/components/common/data-table";
import { Badge, PanelHead, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/domain/types";
import { plural, toneOf } from "@/lib/format";
import type { ImportStatus, ReviewRow, TradeDraft } from "@/lib/imports";

const VISIBLE_ROWS = 100;
const STATUS: Record<ImportStatus, { label: string; tone: "received" | "neutral" | "pending" | "breached" }> = {
  ready: { label: "Ready", tone: "received" },
  possible: { label: "Possible duplicate", tone: "pending" },
  duplicate: { label: "Duplicate", tone: "neutral" },
  invalid: { label: "Invalid", tone: "breached" },
};

const columns: Column<ReviewRow>[] = [
  { header: "Line", cell: (r) => r.line },
  { header: "Status", cell: (r) => <Badge {...STATUS[r.status]} /> },
  { header: "Close date", cell: (r) => r.source.date || "—" },
  { header: "Trade ID", cell: (r) => r.source.ticket || "—" },
  { header: "Symbol", cell: (r) => r.source.symbol || "—" },
  { header: "Side", cell: (r) => (r.source.direction ? <SideBadge side={r.source.direction} /> : "—") },
  { header: "Costs", numeric: true, cell: (r) => r.source.fees || "—" },
  { header: "Net P&L (USD)", numeric: true, tone: (r) => toneOf(r.draft?.net), cell: (r) => r.source.net || "—" },
  { header: "Note", tone: () => "import-note", cell: (r) => r.note || "—" },
];

interface ImportReviewProps {
  rows: readonly ReviewRow[];
  account: Account;
  onConfirm: (drafts: TradeDraft[]) => void;
}

/** Row-by-row result and the explicit confirmation that precedes any import. */
export function ImportReview({ rows, account, onConfirm }: ImportReviewProps) {
  const [filter, setFilter] = useState<ImportStatus | "all">("all");
  const [includePossible, setIncludePossible] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const count = (status: ImportStatus) => rows.filter((r) => r.status === status).length;
  const shown = rows.filter((r) => filter === "all" || r.status === filter);
  const drafts = rows
    .filter((r) => r.status === "ready" || (includePossible && r.status === "possible"))
    .flatMap((r) => r.draft ?? []);

  return (
    <Card className="panel page-panel">
      <PanelHead title="Preview and review" description="Invalid and duplicate rows are never imported. Recorded trades are never changed." />
      <div className="import-tabs">
        <Tabs
          label="Review filter"
          value={filter}
          onChange={setFilter}
          items={[
            ["all", `All ${rows.length}`],
            ["ready", `Ready ${count("ready")}`],
            ["possible", `Possible duplicates ${count("possible")}`],
            ["duplicate", `Duplicates ${count("duplicate")}`],
            ["invalid", `Invalid ${count("invalid")}`],
          ]}
        />
      </div>
      <DataTable columns={columns} rows={shown.slice(0, VISIBLE_ROWS)} rowKey={(r) => String(r.line)} empty="No rows with this status." />
      <div className="import-confirm">
        {shown.length > VISIBLE_ROWS && <p className="muted">{`Showing the first ${VISIBLE_ROWS} of ${shown.length} rows.`}</p>}
        {count("possible") > 0 && (
          <label className="switch">
            <Checkbox
              checked={includePossible}
              onChange={(e) => {
                setIncludePossible(e.target.checked);
                setConfirmed(false);
              }}
            />
            {`Also import ${plural(count("possible"), "possible duplicate")}; I checked they are separate trades`}
          </label>
        )}
        <label className="switch">
          <Checkbox checked={confirmed} disabled={!drafts.length} onChange={(e) => setConfirmed(e.target.checked)} />
          {`I reviewed this preview and want to add ${plural(drafts.length, "trade")} to ${account.label}`}
        </label>
        <div className="report-actions">
          <Button variant="primary" disabled={!confirmed || !drafts.length} onClick={() => onConfirm(drafts)}>
            {`Import ${plural(drafts.length, "trade")}`}
          </Button>
        </div>
        <p className="muted">Imported trades stay Unassigned until you tag a strategy in the Journal.</p>
      </div>
    </Card>
  );
}
