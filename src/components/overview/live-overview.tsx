"use client";

import { useState } from "react";
import { Empty, money, OrdersTable, PositionsTable, STATE_TONE, useLiveView } from "@/components/accounts/live-tables";
import { Notice, PanelHead, Tabs } from "@/components/common/primitives";
import { StatusBadge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { LiveValue, useFadeOn } from "@/components/ui/motion";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { isDemo } from "@/lib/accounts/environment";
import { syncSecond } from "@/lib/connector/live-format";
import { liveChoice, liveChoices } from "@/lib/connector/live-choice";
import type { Account } from "@/lib/domain/types";
import { toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";

type Section = "positions" | "orders";

/**
 * P2J-R2: the compact live picture on Overview, directly below the trading calendar. It shows one account at a time, chosen among the
 * MT5-connected accounts the page's own filters allow, so Real and Demo figures are never added together. The full section, with margin
 * figures and broker balance operations, stays on the account's page.
 */
export function LiveOverview({ accounts }: { accounts: readonly Account[] }) {
  const { liveAccount } = useUi("liveAccount");
  const choices = liveChoices(accounts);
  const account = liveChoice(choices, liveAccount);
  if (!account) {
    return (
      <Card className="panel live-broker mt-4" data-testid="live-overview">
        <PanelHead title="Live MT5 Data" />
        <div className="live-body">
          <Empty>
            <span className="live-empty-text">
              No MT5-connected account in this view.
              <ButtonLink size="small" href="/accounts/connections">Connect MT5 <Glyph char="›" /></ButtonLink>
            </span>
          </Empty>
        </div>
      </Card>
    );
  }
  return <LiveOverviewCard account={account} choices={choices} />;
}

function LiveOverviewCard({ account, choices }: { account: Account; choices: readonly Account[] }) {
  const open = useOpen();
  const [section, setSection] = useState<Section>("positions");
  const { sync, live, error } = useLiveView(account);
  const panel = useFadeOn<HTMLDivElement>(`${account.id}:${section}`);
  const currency = account.currency ?? "USD";
  if (!sync) return null;
  const snap = live && (live.live ?? live.snapshot);
  const at = live?.observedAt ?? sync.lastSuccessAt;
  const figures = [
    ["Balance", snap?.balance ?? null, false],
    ["Equity", snap?.equity ?? null, false],
    ["Floating P&L", snap?.floatingPl ?? null, true],
  ] as const;
  return (
    <Card className="panel live-broker live-overview mt-4" data-testid="live-overview" aria-busy={!live && !error ? true : undefined}>
      <PanelHead title="Live MT5 Data" description={at ? `Last synchronized ${syncSecond(at)}` : "Nothing synchronized yet"}>
        <div className="live-overview-tools">
          <StatusBadge tone={STATE_TONE[sync.state]} className="live-state" data-testid="live-overview-state">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
            {sync.label}
          </StatusBadge>
          <NativeSelect
            aria-label="Live MT5 account"
            className="h-8 text-xs"
            value={account.id}
            options={choices.map((a) => ({ value: a.id, label: `${a.label} · ${isDemo(a) ? "Demo" : "Real"}` }))}
            onValueChange={(id) => setUi({ liveAccount: id })}
          />
          <Button size="small" onClick={() => open.account(account.id)} {...open.intent.account(account.id)}>
            View full account <Glyph char="›" />
          </Button>
        </div>
      </PanelHead>
      <div className="live-body">
        {error ? <Notice className="warning">{error}</Notice> : !live ? (
          <>
            <div className="live-metrics">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[58px]" />)}</div>
            <Skeleton className="mt-4 h-8 w-64 max-w-full" />
            <Skeleton className="live-table-skeleton mt-3" />
          </>
        ) : (
          <>
            {!sync.current && (
              <Notice className="warning live-notice">
                <b>{sync.label}.</b> {sync.detail ? `${sync.detail} ` : ""}{`Figures below are as of ${syncSecond(at)}, not current.`}
              </Notice>
            )}
            {/* Keyed by account: another account's figures appear, they do not "change". */}
            <div className="live-metrics" role="group" aria-label="Account summary" key={account.id}>
              {figures.map(([name, value, signed]) => (
                <div key={name} className="live-figure" role="group" aria-label={`${name}: ${money(value, currency, signed)}`}>
                  <div className="live-figure-label">{name}</div>
                  <div className={`live-figure-value ${signed && value !== null ? toneOf(Number(value)) : ""}`}><LiveValue result={signed} value={value}>{money(value, currency, signed)}</LiveValue></div>
                </div>
              ))}
              <div className="live-figure" role="group" aria-label={`Open positions: ${live.positions.length}`}>
                <div className="live-figure-label">Open positions</div>
                <div className="live-figure-value"><LiveValue value={live.positions.length}>{live.positions.length}</LiveValue></div>
              </div>
            </div>
            <Tabs
              label="Live MT5 tables"
              items={[["positions", `Open Positions (${live.positions.length})`], ["orders", `Pending Orders (${live.orders.length})`]] as const}
              value={section}
              onChange={setSection}
              className="live-tabs"
            />
            <div ref={panel} role="region" aria-label={section === "positions" ? "Open positions" : "Pending orders"} className="live-panel">
              {section === "positions"
                ? <PositionsTable compact live={live} currency={currency} accountId={account.id} pageSize={5} sizes={[5, 10, 20]} />
                : <OrdersTable compact live={live} accountId={account.id} pageSize={5} sizes={[5, 10, 20]} />}
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
