"use client";

import { ChevronDown } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Pagination, usePaging } from "@/components/common/pagination";
import { SideBadge } from "@/components/common/side-badge";
import { LiveValue, useFadeOn } from "@/components/ui/motion";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import type { BadgeTone } from "@/components/ui/badge";
import { fixed, priceDigits, sumDecimals, volume } from "@/lib/connector/live-format";
import { STALE_AFTER_MS, type LivePicture } from "@/lib/connector/live";
import { syncTime, type AccountSync, type SyncState } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";
import { formatIn, toneOf } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { LiveAccount } from "@/server/dal/connector";
import { liveAccountAction } from "@/server/actions/connector";
import { useCaptureVersion, useLive, useSync } from "@/state/live-store";

/**
 * P2J-R2: what the live section of an account page and the compact one on Overview share: the picture, the tables and their pages. Both read
 * the same live channel (state/live-store.ts); neither polls.
 */
export const money = (value: string | null, currency: string, signed = false) => (value === null ? "N/A" : formatIn(Number(value), currency, signed));

export const STATE_TONE: Record<SyncState, BadgeTone> = {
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

export interface LiveView { sync: AccountSync | undefined; live: LiveAccount | null; picture: LivePicture | undefined; error: string }

/** The newest picture of one account. Another account starts empty: figures of the previous one are never shown under its name. */
export function useLiveView(account: Account): LiveView {
  const [saved, setSaved] = useState<{ id: string; run: number; data: LiveAccount | null; error: string } | null>(null);
  const runs = useRef(0);
  const sync = useSync(account);
  const picture = useLive(account.id)?.picture;
  const captures = useCaptureVersion();
  const synced = account.connection?.sync?.lastSuccessAt;
  useEffect(() => {
    // The first answer is shown even when a newer request already runs (the stream opening starts one); an older answer never replaces a newer.
    const id = account.id;
    let timer: number | undefined;
    let ended = false;
    function load(failures: number) {
      const run = ++runs.current;
      liveAccountAction(id).then((result) => {
        setSaved((now) => (now && now.run > run ? now : { id, run, data: result.ok ? result.data : null, error: result.ok ? "" : result.error }));
      }, () => {
        // The server did not answer at all (restart, network). What is shown stays, and the question is asked again, less and less often.
        if (!ended) timer = window.setTimeout(() => load(failures + 1), Math.min(30_000, 1_000 * 2 ** failures) * (0.75 + Math.random() / 2));
      });
    }
    load(0);
    return () => {
      ended = true;
      window.clearTimeout(timer);
    };
  }, [account.id, synced, captures]);
  const own = saved?.id === account.id ? saved : null;
  return { sync, live: own?.data ? withPicture(own.data, picture) : null, picture, error: own?.error ?? "" };
}

type Price = (symbol: string, value: string | null) => ReactNode;

export function priceFormat(live: LiveAccount): Price {
  const digits = priceDigits([
    ...live.positions.map((p) => ({ symbol: p.symbol, prices: [p.openPrice, p.currentPrice, p.stopLoss, p.takeProfit] })),
    ...live.orders.map((o) => ({ symbol: o.symbol, prices: [o.price, o.stopLoss, o.takeProfit] })),
  ], live.digits);
  return function price(symbol, value) {
    return value === null ? <span className="muted">—</span> : fixed(value, digits.get(symbol) ?? 2);
  };
}

/** Oldest first, then by ticket: a row keeps its place while its figures move. */
const stable = <T extends { ticket: string }>(rows: readonly T[], at: (row: T) => string) =>
  [...rows].sort((a, b) => at(a).localeCompare(at(b)) || a.ticket.localeCompare(b.ticket, "en", { numeric: true }));

export const Empty = ({ children }: { children: ReactNode }) => <p className="live-empty">{children}</p>;
export const Num = ({ className, ...props }: ComponentProps<typeof TableCell>) => <TableCell className={cn("num", className)} {...props} />;
export const NumHead = ({ className, ...props }: ComponentProps<typeof TableHead>) => <TableHead className={cn("num", className)} {...props} />;

/** A table in its own frame that scrolls sideways there, never the page, with a soft edge where more is hidden. */
function LiveFrame({ rows, size, pages, turn, children }: { rows: number; size: number; pages: number; turn: string; children: ReactNode }) {
  const table = useFadeOn<HTMLDivElement>(turn);
  const measure = useCallback((frame: HTMLDivElement | null) => {
    const scroller = frame?.querySelector<HTMLElement>("[data-slot=table-container]");
    if (!frame || !scroller) return;
    const update = () => {
      frame.dataset.left = String(scroller.scrollLeft > 1);
      frame.dataset.right = String(scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1);
    };
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    scroller.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", update);
    };
  }, []);
  // With several pages the last, shorter one keeps the height of a full page, so the pager under it does not jump.
  const missing = pages > 1 ? size - rows : 0;
  return (
    <div ref={measure} className="scroll-hint">
      <div ref={table} style={missing > 0 ? { paddingBottom: missing * 38 } : undefined}>{children}</div>
    </div>
  );
}

/** The columns a narrow frame leaves out, on request. */
function MoreButton({ open, onToggle, label }: { open: boolean; onToggle: () => void; label: string }) {
  return (
    <TableCell className="row-more">
      <button type="button" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} details of ${label}`} onClick={onToggle}>
        <ChevronDown aria-hidden="true" />
      </button>
    </TableCell>
  );
}
function RowDetails({ items }: { items: [string, ReactNode][] }) {
  return (
    <tr className="row-details">
      <td colSpan={9}>
        <dl>{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      </td>
    </tr>
  );
}

interface TableProps { live: LiveAccount; accountId: string; compact?: boolean; pageSize: number; sizes: readonly number[] }

/** Open positions, one page at a time. The totals always count every open position of the account, not the visible page. */
export function PositionsTable({ live, currency, accountId, compact = false, pageSize, sizes }: TableProps & { currency: string }) {
  const paging = usePaging(stable(live.positions, (p) => p.openedAt), `${accountId}:positions`, pageSize);
  const [open, setOpen] = useState<string | null>(null);
  if (!live.positions.length) return <Empty>No open positions.</Empty>;
  const price = priceFormat(live);
  const total = sumDecimals(live.positions.map((p) => p.profit).filter((v): v is string => v !== null), 2);
  const lots = sumDecimals(live.positions.map((p) => p.volume), 8);
  const second = compact ? "col-2" : undefined;
  const third = compact ? "col-3" : undefined;
  const fourth = compact ? "col-4" : undefined;
  return (
    <>
      <LiveFrame rows={paging.rows.length} size={paging.size} pages={paging.pages} turn={paging.turn}>
        <Table className={cn("live-table", compact && "compact")}>
          <thead>
            <TableRow>
              {!compact && <TableHead>Ticket</TableHead>}
              <TableHead>Symbol</TableHead><TableHead>Side</TableHead><NumHead className={third}>{compact ? "Lots" : "Volume"}</NumHead>
              <NumHead className={third}>Entry price</NumHead><NumHead className={fourth}>Current price</NumHead><NumHead className={second}>Stop loss</NumHead>
              <NumHead className={second}>Take profit</NumHead><NumHead>Floating P&L</NumHead>
              {compact && <TableHead className="row-more"><span className="sr-only">Details</span></TableHead>}
            </TableRow>
          </thead>
          <tbody>
            {paging.rows.map((p) => (
              <Fragment key={p.ticket}>
                <TableRow data-ticket={p.ticket}>
                  {!compact && <TableCell className="muted">{p.ticket}</TableCell>}
                  <TableCell className="font-medium">{p.symbol}</TableCell>
                  <TableCell><SideBadge side={p.direction} /></TableCell>
                  <Num className={third}>{volume(p.volume)}</Num>
                  <Num className={third}>{price(p.symbol, p.openPrice)}</Num>
                  <Num className={fourth}><LiveValue value={p.currentPrice}>{price(p.symbol, p.currentPrice)}</LiveValue></Num>
                  <Num className={second}>{price(p.symbol, p.stopLoss)}</Num>
                  <Num className={second}>{price(p.symbol, p.takeProfit)}</Num>
                  <Num className={cn("font-medium", p.profit !== null && toneOf(Number(p.profit)))}><LiveValue result value={p.profit}>{money(p.profit, currency, true)}</LiveValue></Num>
                  {compact && <MoreButton open={open === p.ticket} onToggle={() => setOpen(open === p.ticket ? null : p.ticket)} label={`${p.symbol} ${p.direction}`} />}
                </TableRow>
                {compact && open === p.ticket && (
                  <RowDetails items={[["Lots", volume(p.volume)], ["Entry price", price(p.symbol, p.openPrice)], ["Current price", price(p.symbol, p.currentPrice)], ["Stop loss", price(p.symbol, p.stopLoss)], ["Take profit", price(p.symbol, p.takeProfit)], ["Ticket", p.ticket], ["Opened", syncTime(p.openedAt)]]} />
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <TableRow>
              <TableCell colSpan={compact ? 2 : 3}>{`Total · ${live.positions.length} ${live.positions.length === 1 ? "position" : "positions"}`}</TableCell>
              <Num className={third}>{volume(lots)}</Num>
              {compact ? <><TableCell className="col-3" /><TableCell className="col-4" /><TableCell className="col-2" /><TableCell className="col-2" /></> : <TableCell colSpan={4} />}
              <Num className={toneOf(Number(total))} data-testid="positions-total">{formatIn(Number(total), currency, true)}</Num>
              {compact && <TableCell className="row-more" />}
            </TableRow>
          </tfoot>
        </Table>
      </LiveFrame>
      <Pagination paging={paging} noun="positions" sizes={sizes} />
    </>
  );
}

export function OrdersTable({ live, accountId, compact = false, pageSize, sizes }: TableProps) {
  const paging = usePaging(stable(live.orders, (o) => o.placedAt), `${accountId}:orders`, pageSize);
  const [open, setOpen] = useState<string | null>(null);
  if (!live.orders.length) return <Empty>No pending orders.</Empty>;
  const price = priceFormat(live);
  const second = compact ? "col-2" : undefined;
  const third = compact ? "col-3" : undefined;
  const expires = (o: LiveAccount["orders"][number]) => (o.expiresAt ? syncTime(o.expiresAt) : <span className="muted">Good till cancelled</span>);
  return (
    <>
      <LiveFrame rows={paging.rows.length} size={paging.size} pages={paging.pages} turn={paging.turn}>
        <Table className={cn("live-table", compact && "compact")}>
          <thead>
            <TableRow>
              {!compact && <TableHead>Ticket</TableHead>}
              <TableHead>Symbol</TableHead><TableHead>Type</TableHead><NumHead className={third}>{compact ? "Lots" : "Volume"}</NumHead><NumHead>Price</NumHead>
              <NumHead className={second}>Stop loss</NumHead><NumHead className={second}>Take profit</NumHead><TableHead className={third}>Placed</TableHead>
              <TableHead className={second}>Expires</TableHead>
              {compact && <TableHead className="row-more"><span className="sr-only">Details</span></TableHead>}
            </TableRow>
          </thead>
          <tbody>
            {paging.rows.map((o) => (
              <Fragment key={o.ticket}>
                <TableRow data-ticket={o.ticket}>
                  {!compact && <TableCell className="muted">{o.ticket}</TableCell>}
                  <TableCell className="font-medium">{o.symbol}</TableCell>
                  <TableCell><SideBadge side={o.type} /></TableCell>
                  <Num className={third}>{volume(o.volume)}</Num>
                  <Num><LiveValue value={o.price}>{price(o.symbol, o.price)}</LiveValue></Num>
                  <Num className={second}>{price(o.symbol, o.stopLoss)}</Num>
                  <Num className={second}>{price(o.symbol, o.takeProfit)}</Num>
                  <TableCell className={third}>{syncTime(o.placedAt)}</TableCell>
                  <TableCell className={second}>{expires(o)}</TableCell>
                  {compact && <MoreButton open={open === o.ticket} onToggle={() => setOpen(open === o.ticket ? null : o.ticket)} label={`${o.symbol} ${o.type.replace(/_/g, " ")}`} />}
                </TableRow>
                {compact && open === o.ticket && (
                  <RowDetails items={[["Lots", volume(o.volume)], ["Stop loss", price(o.symbol, o.stopLoss)], ["Take profit", price(o.symbol, o.takeProfit)], ["Placed", syncTime(o.placedAt)], ["Expires", expires(o)], ["Ticket", o.ticket]]} />
                )}
              </Fragment>
            ))}
          </tbody>
        </Table>
      </LiveFrame>
      <Pagination paging={paging} noun="orders" sizes={sizes} />
    </>
  );
}
