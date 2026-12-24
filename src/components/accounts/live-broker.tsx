"use client";

import { useEffect, useState } from "react";
import { Notice, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { syncTime } from "@/lib/connector/state";
import type { Account } from "@/lib/domain/types";
import { formatIn } from "@/lib/format";
import type { LiveAccount } from "@/server/dal/connector";
import { liveAccountAction, resolveCandidateAction } from "@/server/actions/connector";
import { refreshFromServer } from "./mt5-connect";

const money = (value: string | null, currency: string) => (value === null ? "N/A" : formatIn(Number(value), currency, true));
const text = (value: string | null) => value ?? "N/A";

/**
 * P2J: what the connector last reported for this account. Open positions and orders are never realized P&L; broker balance operations are
 * shown as broker history and never become financial ledger records. Outside the Connected state everything is labelled with its time.
 */
export function LiveBroker({ account }: { account: Account }) {
  const [live, setLive] = useState<LiveAccount | null>(null);
  const [error, setError] = useState("");
  const sync = account.connection?.sync;
  const currency = account.currency ?? "USD";

  useEffect(() => {
    let cancelled = false;
    void liveAccountAction(account.id).then((result) => {
      if (cancelled) return;
      if (result.ok) setLive(result.data);
      else setError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [account.id, sync?.lastSuccessAt]);

  if (!sync) return null;
  if (error) return <Notice className="warning">{error}</Notice>;
  if (!live) return <Card className="panel" aria-busy="true"><PanelHead title="Live MT5 data" description="Loading…" /></Card>;
  const asOf = live.observedAt ? `as of ${syncTime(live.observedAt)}` : "nothing reported yet";
  return (
    <Card className="panel" data-testid="live-broker">
      <PanelHead
        title="Live MT5 data"
        description={sync.current ? `Synchronized ${asOf}.` : `${sync.label}: shown ${asOf}, not current.`}
      />
      {live.candidates.map((c) => (
        <Notice key={c.position} className="warning">
          {`Position ${c.position} (${c.symbol} ${c.direction}, closed ${syncTime(c.closedAt)}, net ${money(c.net, currency)}) resembles a historical manual trade. `}
          <Button size="small" onClick={async () => { const r = await resolveCandidateAction(account.id, c.position, "same", c.manualTradeIds[0]); if (r.ok) await refreshFromServer(); }}>
            Same trade: keep manual record
          </Button>{" "}
          <Button size="small" onClick={async () => { const r = await resolveCandidateAction(account.id, c.position, "separate"); if (r.ok) await refreshFromServer(); }}>
            Save as separate trade
          </Button>
        </Notice>
      ))}
      {live.snapshot && (
        <p className="conn-detail">
          {`Margin ${money(live.snapshot.margin, currency)} · Free margin ${money(live.snapshot.freeMargin, currency)} · Margin level ${live.snapshot.marginLevel === null ? "N/A" : `${live.snapshot.marginLevel}%`} · Credit ${money(live.snapshot.credit, currency)}`}
        </p>
      )}
      <h4>{`Open positions (${live.positions.length})`}</h4>
      {live.positions.length ? (
        <Table>
          <thead><TableRow><TableHead>Ticket</TableHead><TableHead>Symbol</TableHead><TableHead>Side</TableHead><TableHead>Volume</TableHead><TableHead>Entry</TableHead><TableHead>Current</TableHead><TableHead>S/L</TableHead><TableHead>T/P</TableHead><TableHead>Floating P&L</TableHead></TableRow></thead>
          <tbody>
            {live.positions.map((p) => (
              <TableRow key={p.ticket}>
                <TableCell>{p.ticket}</TableCell><TableCell>{p.symbol}</TableCell><TableCell>{p.direction}</TableCell><TableCell>{p.volume}</TableCell>
                <TableCell>{p.openPrice}</TableCell><TableCell>{text(p.currentPrice)}</TableCell><TableCell>{text(p.stopLoss)}</TableCell>
                <TableCell>{text(p.takeProfit)}</TableCell><TableCell>{money(p.profit, currency)}</TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      ) : <p className="conn-detail">No open positions reported.</p>}
      <h4>{`Pending orders (${live.orders.length})`}</h4>
      {live.orders.length ? (
        <Table>
          <thead><TableRow><TableHead>Ticket</TableHead><TableHead>Symbol</TableHead><TableHead>Type</TableHead><TableHead>Volume</TableHead><TableHead>Price</TableHead><TableHead>S/L</TableHead><TableHead>T/P</TableHead></TableRow></thead>
          <tbody>
            {live.orders.map((o) => (
              <TableRow key={o.ticket}>
                <TableCell>{o.ticket}</TableCell><TableCell>{o.symbol}</TableCell><TableCell>{o.type.replace(/_/g, " ")}</TableCell><TableCell>{o.volume}</TableCell>
                <TableCell>{o.price}</TableCell><TableCell>{text(o.stopLoss)}</TableCell><TableCell>{text(o.takeProfit)}</TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      ) : <p className="conn-detail">No pending orders reported.</p>}
      {live.balanceHistory.length > 0 && (
        <>
          <h4>Broker balance operations</h4>
          <p className="conn-detail">Deposits, withdrawals and adjustments as MT5 reports them. They are not trading P&L and are not added to Finances.</p>
          <Table>
            <thead><TableRow><TableHead>Deal</TableHead><TableHead>Type</TableHead><TableHead>Time</TableHead><TableHead>Amount</TableHead></TableRow></thead>
            <tbody>
              {live.balanceHistory.map((b) => (
                <TableRow key={b.ticket}><TableCell>{b.ticket}</TableCell><TableCell>{b.type.replace(/_/g, " ")}</TableCell><TableCell>{syncTime(b.executedAt)}</TableCell><TableCell>{money(b.amount, currency)}</TableCell></TableRow>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </Card>
  );
}
