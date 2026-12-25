"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Notice, PanelHead, Tabs } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge, type BadgeTone } from "@/components/ui/badge";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { fixed, priceDigits, sumDecimals, syncSecond, volume } from "@/lib/connector/live-format";
import { QUIET_AFTER_MS, STALE_AFTER_MS, type LivePicture } from "@/lib/connector/live";
import { syncTime, type SyncState } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";
import { formatIn, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LiveAccount } from "@/server/dal/connector";
import { liveAccountAction, resolveCandidateAction } from "@/server/actions/connector";
import { useCaptureVersion, useLive, useSync } from "@/state/live-store";
import { refreshFromServer } from "./mt5-connect";

const money = (value: string | null, currency: string, signed = false) => (value === null ? "N/A" : formatIn(Number(value), currency, signed));
const label = (type: string) => type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ");

const STATE_TONE: Record<SyncState, BadgeTone> = {
  connected: "received",
  synchronizing: "info",
  connecting: "info",
  paused: "neutral",
  stale: "pending",
  offline: "pending",
  failed: "breached",
  disconnected: "neutral",
  not_connected: "neutral",
};

/** The saved picture with everything a newer live message carried; its figures, positions and orders belong to that one message. */
function withPicture(saved: LiveAccount, picture: LivePicture | undefined): LiveAccount {
  // A synchronization saved between two live messages is no reason to step back; without a stream the newer of the two counts.
  const behind = picture && saved.observedAt !== null ? Date.parse(saved.observedAt) - Date.parse(picture.receivedAt) : 0;
  if (!picture || behind > (picture.streaming ? STALE_AFTER_MS : 0)) return saved;
  const at = picture.receivedAt;
  return {
    ...saved, positions: picture.positions, orders: picture.orders, observedAt: at, live: { observedAt: at, positionsAt: at, ...picture.figures },
    digits: { ...saved.digits, ...picture.digits },
  };
}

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
 * positions and orders together. Only this section and the account figures re-render; the tab, the scroll position and the charts stay.
 */
export function LiveBroker({ account }: { account: Account }) {
  const [saved, setSaved] = useState<LiveAccount | null>(null);
  const [error, setError] = useState("");
  const [section, setSection] = useState<Section>("positions");
  const sync = useSync(account);
  const picture = useLive(account.id)?.picture;
  const captures = useCaptureVersion();
  const synced = account.connection?.sync?.lastSuccessAt;
  const currency = account.currency ?? "USD";

  useEffect(() => {
    let cancelled = false;
    void liveAccountAction(account.id).then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setSaved(result.data);
        setError("");
      } else setError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [account.id, synced, captures]);

  if (!sync) return null;
  const live = saved && withPicture(saved, picture);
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
  const digits = priceDigits([
    ...live.positions.map((p) => ({ symbol: p.symbol, prices: [p.openPrice, p.currentPrice, p.stopLoss, p.takeProfit] })),
    ...live.orders.map((o) => ({ symbol: o.symbol, prices: [o.price, o.stopLoss, o.takeProfit] })),
  ], live.digits);
  const price = (symbol: string, value: string | null) => (value === null ? <span className="muted">—</span> : fixed(value, digits.get(symbol) ?? 2));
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
          <LiveFigure label="Used margin" value={money(snap?.margin ?? null, currency)} />
          <LiveFigure label="Free margin" value={money(snap?.freeMargin ?? null, currency)} />
          <LiveFigure label="Margin level" value={snap?.marginLevel == null ? "N/A" : `${fixed(snap.marginLevel, 2)}%`} />
          <LiveFigure label="Credit" value={money(snap?.credit ?? null, currency)} />
        </div>
        <p className="live-caption">
          {snap ? `Account figures as of ${syncSecond(snap.observedAt)}` : "No account figures reported yet"}
          {quiet && <span data-testid="live-quiet">{`. MT5 has reported no price change since ${syncSecond(picture.changedAt)}: the market may be closed or quiet.`}</span>}
        </p>

        <Tabs label="Live MT5 data" items={tabs} value={section} onChange={setSection} className="live-tabs" />
        <div role="region" aria-label={tabs.find(([id]) => id === section)![1]} className="live-panel">
          {section === "positions" && <Positions live={live} currency={currency} price={price} />}
          {section === "orders" && <Orders live={live} price={price} />}
          {section === "balance" && <BalanceOperations live={live} currency={currency} />}
        </div>
      </div>
    </Card>
  );
}

function LiveFigure({ label, value }: { label: string; value: string }) {
  return (
    <div className="live-figure" role="group" aria-label={`${label}: ${value}`}>
      <div className="live-figure-label">{label}</div>
      <div className="live-figure-value">{value}</div>
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="live-empty">{children}</p>;
const Num = ({ className, ...props }: React.ComponentProps<typeof TableCell>) => <TableCell className={cn("num", className)} {...props} />;
const NumHead = ({ className, ...props }: React.ComponentProps<typeof TableHead>) => <TableHead className={cn("num", className)} {...props} />;

function Side({ side }: { side: string }) {
  const buy = side.toLowerCase().startsWith("buy");
  return <StatusBadge tone={buy ? "info" : "pending"} className={cn("live-side", buy && "buy")}>{label(side)}</StatusBadge>;
}

function Positions({ live, currency, price }: { live: LiveAccount; currency: string; price: (symbol: string, v: string | null) => ReactNode }) {
  if (!live.positions.length) return <Empty>No open positions.</Empty>;
  const reported = live.positions.map((p) => p.profit).filter((v): v is string => v !== null);
  const missing = live.positions.length - reported.length;
  const total = sumDecimals(reported, 2);
  const lots = sumDecimals(live.positions.map((p) => p.volume), 8);
  const snap = live.live ?? live.snapshot;
  const positionsAt = live.live?.positionsAt ?? live.observedAt;
  const sameMoment = snap?.observedAt === positionsAt;
  return (
    <>
      <Table className="live-table">
        <thead>
          <TableRow>
            <TableHead>Ticket</TableHead><TableHead>Symbol</TableHead><TableHead>Side</TableHead><NumHead>Volume</NumHead><NumHead>Entry price</NumHead>
            <NumHead>Current price</NumHead><NumHead>Stop loss</NumHead><NumHead>Take profit</NumHead><NumHead>Floating P&L</NumHead>
          </TableRow>
        </thead>
        <tbody>
          {live.positions.map((p) => (
            <TableRow key={p.ticket}>
              <TableCell className="muted">{p.ticket}</TableCell>
              <TableCell className="font-medium">{p.symbol}</TableCell>
              <TableCell><Side side={p.direction} /></TableCell>
              <Num>{volume(p.volume)}</Num>
              <Num>{price(p.symbol, p.openPrice)}</Num>
              <Num>{price(p.symbol, p.currentPrice)}</Num>
              <Num>{price(p.symbol, p.stopLoss)}</Num>
              <Num>{price(p.symbol, p.takeProfit)}</Num>
              <Num className={cn("font-medium", p.profit !== null && toneOf(Number(p.profit)))}>{money(p.profit, currency, true)}</Num>
            </TableRow>
          ))}
        </tbody>
        <tfoot>
          <TableRow>
            <TableCell colSpan={3}>{`Total · ${live.positions.length} ${live.positions.length === 1 ? "position" : "positions"}`}</TableCell>
            <Num>{volume(lots)}</Num>
            <TableCell colSpan={4} />
            <Num className={toneOf(Number(total))} data-testid="positions-total">{formatIn(Number(total), currency, true)}</Num>
          </TableRow>
        </tfoot>
      </Table>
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
    </>
  );
}

function Orders({ live, price }: { live: LiveAccount; price: (symbol: string, v: string | null) => ReactNode }) {
  if (!live.orders.length) return <Empty>No pending orders.</Empty>;
  return (
    <Table className="live-table">
      <thead>
        <TableRow>
          <TableHead>Ticket</TableHead><TableHead>Symbol</TableHead><TableHead>Type</TableHead><NumHead>Volume</NumHead><NumHead>Price</NumHead>
          <NumHead>Stop loss</NumHead><NumHead>Take profit</NumHead><TableHead>Placed</TableHead><TableHead>Expires</TableHead>
        </TableRow>
      </thead>
      <tbody>
        {live.orders.map((o) => (
          <TableRow key={o.ticket}>
            <TableCell className="muted">{o.ticket}</TableCell>
            <TableCell className="font-medium">{o.symbol}</TableCell>
            <TableCell><Side side={o.type} /></TableCell>
            <Num>{volume(o.volume)}</Num>
            <Num>{price(o.symbol, o.price)}</Num>
            <Num>{price(o.symbol, o.stopLoss)}</Num>
            <Num>{price(o.symbol, o.takeProfit)}</Num>
            <TableCell>{syncTime(o.placedAt)}</TableCell>
            <TableCell>{o.expiresAt ? syncTime(o.expiresAt) : <span className="muted">Good till cancelled</span>}</TableCell>
          </TableRow>
        ))}
      </tbody>
    </Table>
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
