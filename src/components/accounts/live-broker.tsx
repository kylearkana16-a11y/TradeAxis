"use client";

import { useState } from "react";
import { Notice, PanelHead, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LiveValue, useFadeOn } from "@/components/ui/motion";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { fixed, sumDecimals, syncSecond } from "@/lib/connector/live-format";
import { QUIET_AFTER_MS } from "@/lib/connector/live";
import { syncTime } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";
import type { LiveAccount } from "@/server/dal/connector";
import { resolveCandidateAction } from "@/server/actions/connector";
import { Empty, money, Num, NumHead, OrdersTable, PositionsTable, STATE_TONE, useLiveView } from "./live-tables";
import { refreshFromServer } from "./mt5-connect";

const label = (type: string) => type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ");

type Section = "positions" | "orders" | "balance";

/**
 * P2J: what the connector last reported for this account. Open positions and orders are never realized P&L; broker balance operations are
 * shown as broker history and never become financial ledger records. Outside the Connected state everything is labelled with its time.
 *
 * P2J-R: the connection state and the last successful synchronization lead the section; margin figures are neutral amounts in their own
 * cards; positions, orders and balance operations are tabs. Every figure carries the time it was reported: the account figures (one
 * snapshot row) and the position rows are stored from different messages when only prices moved, so they are never forced to agree.
 *
 * P2J-R1: the account figures come from the newest connector message (`live.live`, overwritten per message; the throttled snapshot
 * history is only the fallback before the first one). When that message also carried the position list, figures and positions are from
 * the same message and say so; otherwise each keeps its own time. Figures are shown exactly as MT5 reported them, never recomputed.
 *
 * P2J-R1-R: the saved picture loaded here is replaced by every newer live message (LiveStream, within a second or two of MT5), figures,
 * positions and orders together. Only this section and the account figures re-render; the tab, the page, the scroll position and the charts stay.
 *
 * P2J-R2: the tables and the picture are shared with the compact section on Overview (live-tables.tsx).
 */
export function LiveBroker({ account }: { account: Account }) {
  const [section, setSection] = useState<Section>("positions");
  const panel = useFadeOn<HTMLDivElement>(section);
  const { sync, live, picture, error } = useLiveView(account);
  const currency = account.currency ?? "USD";

  if (!sync) return null;
  const at = live?.observedAt ?? sync.lastSuccessAt;
  const head = (
    <PanelHead title="Live MT5 data" description={at ? `Last synchronized ${syncSecond(at)}` : "Nothing synchronized yet"}>
      <StatusBadge tone={STATE_TONE[sync.state]} className="live-state" data-testid="live-state">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        {sync.label}
      </StatusBadge>
    </PanelHead>
  );

  if (error) {
    return (
      <Card className="panel page-panel live-broker" data-testid="live-broker">
        {head}
        <div className="live-body"><Notice className="warning">{error}</Notice></div>
      </Card>
    );
  }
  if (!live) {
    return (
      <Card className="panel page-panel live-broker" data-testid="live-broker" aria-busy="true">
        {head}
        <div className="live-body">
          <div className="live-metrics">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[64px]" />)}
          </div>
          <Skeleton className="mt-4 h-8 w-80 max-w-full" />
          <Skeleton className="live-table-skeleton mt-3" />
        </div>
      </Card>
    );
  }

  const snap = live.live ?? live.snapshot;
  const quiet = sync.current && picture !== undefined && live.positions.length > 0 && Date.parse(picture.receivedAt) - Date.parse(picture.changedAt) > QUIET_AFTER_MS;
  const counts: Record<Section, number> = { positions: live.positions.length, orders: live.orders.length, balance: live.balanceHistory.length };
  const tabs = [
    ["positions", `Open positions (${counts.positions})`],
    ["orders", `Pending orders (${counts.orders})`],
    ["balance", `Broker balance operations (${counts.balance})`],
  ] as const;

  return (
    <Card className="panel page-panel live-broker" data-testid="live-broker">
      {head}
      <div className="live-body">
        {!sync.current && (
          <Notice className="warning live-notice">
            <b>{sync.label}.</b> {sync.detail ? `${sync.detail} ` : ""}
            {`Figures below are as of ${syncSecond(at)}, not current.`}
          </Notice>
        )}
        {live.candidates.map((c) => (
          <Notice key={c.position} className="warning live-notice">
            {`Position ${c.position} (${c.symbol} ${c.direction}, closed ${syncTime(c.closedAt)}, net ${money(c.net, currency, true)}) resembles a historical manual trade. `}
            <Button size="small" onClick={async () => { const r = await resolveCandidateAction(account.id, c.position, "same", c.manualTradeIds[0]); if (r.ok) await refreshFromServer(); }}>
              Same trade: keep manual record
            </Button>{" "}
            <Button size="small" onClick={async () => { const r = await resolveCandidateAction(account.id, c.position, "separate"); if (r.ok) await refreshFromServer(); }}>
              Save as separate trade
            </Button>
          </Notice>
        ))}

        <div className="live-metrics" role="group" aria-label="Margin">
          <LiveFigure label="Used margin" raw={snap?.margin} value={money(snap?.margin ?? null, currency)} />
          <LiveFigure label="Free margin" raw={snap?.freeMargin} value={money(snap?.freeMargin ?? null, currency)} />
          <LiveFigure label="Margin level" raw={snap?.marginLevel} value={snap?.marginLevel == null ? "N/A" : `${fixed(snap.marginLevel, 2)}%`} />
          <LiveFigure label="Credit" value={money(snap?.credit ?? null, currency)} />
        </div>
        <p className="live-caption">
          {snap ? `Account figures as of ${syncSecond(snap.observedAt)}` : "No account figures reported yet"}
          {quiet && <span data-testid="live-quiet">{`. MT5 has reported no price change since ${syncSecond(picture.changedAt)}: the market may be closed or quiet.`}</span>}
        </p>

        <Tabs label="Live MT5 data" items={tabs} value={section} onChange={setSection} className="live-tabs" />
        <div ref={panel} role="region" aria-label={tabs.find(([id]) => id === section)![1]} className="live-panel">
          {section === "positions" && <><PositionsTable live={live} currency={currency} accountId={account.id} pageSize={10} sizes={[5, 10, 20]} /><PositionsCaption live={live} currency={currency} /></>}
          {section === "orders" && <OrdersTable live={live} accountId={account.id} pageSize={10} sizes={[5, 10, 20]} />}
          {section === "balance" && <BalanceOperations live={live} currency={currency} />}
        </div>
      </div>
    </Card>
  );
}

function LiveFigure({ label, value, raw }: { label: string; value: string; raw?: string | null }) {
  return (
    <div className="live-figure" role="group" aria-label={`${label}: ${value}`}>
      <div className="live-figure-label">{label}</div>
      <div className="live-figure-value"><LiveValue value={raw}>{value}</LiveValue></div>
    </div>
  );
}

function PositionsCaption({ live, currency }: { live: LiveAccount; currency: string }) {
  if (!live.positions.length) return null;
  const reported = live.positions.map((p) => p.profit).filter((v): v is string => v !== null);
  const missing = live.positions.length - reported.length;
  const total = sumDecimals(reported, 2);
  const snap = live.live ?? live.snapshot;
  const positionsAt = live.live?.positionsAt ?? live.observedAt;
  const sameMoment = snap?.observedAt === positionsAt;
  return (
    <p className="live-caption">
      {`Positions as of ${syncSecond(positionsAt)}. Floating P&L is MT5's position profit in ${currency}`}
      {missing > 0 ? `; ${missing} not reported, left out of the total.` : "."}
      {snap?.floatingPl != null && (!sameMoment || snap.floatingPl !== total) && (
        <span data-testid="account-floating-note">
          {" Account floating P&L "}
          <span className="whitespace-nowrap">{money(snap.floatingPl, currency, true)}</span>
          {` as of ${syncSecond(snap.observedAt)}`}
          {sameMoment
            ? ", from the same MT5 message as these positions, as MT5 reported it for the account."
            : snap.observedAt > (positionsAt ?? "") ? ", read in a later message than these positions." : ": reported in an earlier message, so prices may have moved since."}
        </span>
      )}
    </p>
  );
}

function BalanceOperations({ live, currency }: { live: LiveAccount; currency: string }) {
  return (
    <>
      {live.balanceHistory.length ? (
        <Table className="live-table">
          <thead>
            <TableRow><TableHead>Deal</TableHead><TableHead>Type</TableHead><TableHead>Time</TableHead><NumHead>Amount</NumHead></TableRow>
          </thead>
          <tbody>
            {live.balanceHistory.map((b) => (
              <TableRow key={b.ticket}>
                <TableCell className="muted">{b.ticket}</TableCell>
                <TableCell>{label(b.type)}</TableCell>
                <TableCell>{syncTime(b.executedAt)}</TableCell>
                <Num>{money(b.amount, currency, true)}</Num>
              </TableRow>
            ))}
          </tbody>
        </Table>
      ) : <Empty>No broker balance operations reported.</Empty>}
      <p className="live-caption">As MT5 reports them, newest first (up to 50). Not trading P&L, and never added to Finances.</p>
    </>
  );
}
