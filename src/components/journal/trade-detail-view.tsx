"use client";

import { Label, Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState } from "react";
import { Metric, MetricGrid } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, StatLine } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { Account, Trade } from "@/lib/domain/types";
import { isAssigned, strategyName } from "@/lib/finance/attribution";
import { roundCents } from "@/lib/finance/money";
import { realizedR } from "@/lib/finance/r-multiple";
import { formatNumber, formatPrice, formatR, formatUsd, toneOf } from "@/lib/format";
import { MAX_IMAGES, readTradeImages } from "@/lib/journal";
import { manilaTime } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { saveAttribution, saveNotes as saveSavedNotes } from "@/state/trading-saves";
import { safeReturnPath } from "@/state/use-open";
import { useQueryState } from "@/state/use-query-state";
import { attributeTrade, emptyJournal, newId, updateJournal, useWorkspace } from "@/state/workspace-store";
import { ManualTradeForm, RemoveTradeButton } from "./manual-trade-form";
import { TradeRiskForm } from "./trade-risk-form";
import { TradeScreenshots } from "./trade-screenshots";

const UNASSIGNED = "unassigned";
const SESSION_ONLY = "Saved for this session only; browser storage is unavailable or full.";
/** Personal mode: screenshots wait for private file storage (P2H). */
const NO_FILE_STORAGE = "Screenshots are not saved yet: private file storage comes in a later phase. Images added now stay for this visit only.";

/** Saves the typed notes; true when saved, or the reason nothing was saved. */
export type SaveNotes = () => Promise<true | string>;

function returnLabel(path: string) {
  if (path.startsWith("/calendar/")) return "daily overview";
  if (path.startsWith("/strategies/")) return "strategy";
  return path.startsWith("/accounts/") ? "account" : "trade history";
}

export function TradeDetailView({ tradeId }: { tradeId: string }) {
  const { accounts, trades } = useWorkspace();
  const [params] = useQueryState();
  const [correcting, setCorrecting] = useState(false);
  const [notice, setNotice] = useState("");
  const trade = trades.find((t) => t.id === tradeId);
  const account = accounts.find((a) => a.id === trade?.account);

  if (!trade || !account) {
    return (
      <PageHeader
        title="Trade not found"
        description="This trade does not exist."
        actions={<ButtonLink href="/journal">Back to Journal</ButtonLink>}
      />
    );
  }

  const back = safeReturnPath(params.get("from"), "/journal");
  const gross = trade.fees === null ? null : roundCents(trade.net + trade.fees);
  const r = realizedR(trade);
  return (
    <>
      <ButtonLink size="small" className="back-button" href={back}>
        <Glyph char="‹" /> Back to {returnLabel(back)}
      </ButtonLink>
      <PageHeader
        title={`${trade.symbol} · ${trade.id}`}
        description={`Trade journal · ${account.label} · ${account.platform} #${account.login}`}
        actions={
          PERSONAL && trade.source === "Manual" && !correcting ? (
            <>
              <Button onClick={() => setCorrecting(true)}>Correct trade</Button>
              <RemoveTradeButton trade={trade} back={back} />
            </>
          ) : undefined
        }
      />
      {correcting && (
        <ManualTradeForm
          trade={trade}
          onSaved={(text) => {
            setCorrecting(false);
            setNotice(text);
          }}
          onCancel={() => setCorrecting(false)}
        />
      )}
      {notice && (
        <div className="profile-status" role="status">
          {notice}
        </div>
      )}
      <MetricGrid className="day-stat-grid">
        <Metric label="Net realized P&L" value={formatUsd(trade.net, true)} hint="USD · after costs" tone={toneOf(trade.net)} />
        <Metric label="Gross realized P&L" value={formatUsd(gross, true)} hint="Before fees" tone={toneOf(gross)} />
        <Metric label="Execution costs" value={formatUsd(trade.fees)} hint="Recorded fees" />
        <Metric
          label="Realized R"
          value={formatR(r)}
          hint="Net P&L ÷ initial risk"
          tone={toneOf(r)}
          context={r === null ? "Initial risk not provided" : `${formatUsd(trade.initialRisk)} initial risk`}
        />
      </MetricGrid>
      <TradeReview trade={trade} account={account} />
      <PageFooter>{PERSONAL ? "TradeAxis · Saved trade journal. Screenshots are not stored yet." : "TradeAxis · Browser-only journal demo."}</PageFooter>
    </>
  );
}

/** Strategy, screenshots and notes. As in V13, every save here also keeps the text typed so far. */
function TradeReview({ trade, account }: { trade: Trade; account: Account }) {
  const { journal, storageAvailable } = useWorkspace();
  const entry = journal[trade.id] ?? emptyJournal;
  const [draft, setDraft] = useState<{ notes?: string; lesson?: string }>({});
  const [status, setStatus] = useState("");
  const { notes, lesson } = { ...entry, ...draft };

  /** Demo: browser storage. Personal: the server, and only when something was typed. */
  const saveNotes: SaveNotes = async () => {
    if (!PERSONAL) return updateJournal(trade.id, (current) => ({ ...current, ...draft })) || SESSION_ONLY;
    if (!("notes" in draft) && !("lesson" in draft)) return true;
    const result = await saveSavedNotes(trade.id, notes, lesson);
    if (!result.ok) return result.error;
    setDraft({});
    return true;
  };

  async function attach(files: File[], category: string) {
    await saveNotes();
    const { images, errors } = await readTradeImages(files, { category, room: MAX_IMAGES - entry.images.length, newId });
    const stored = updateJournal(trade.id, (current) => ({
      ...current,
      images: [...current.images, ...images].slice(0, MAX_IMAGES),
    }));
    const saved = PERSONAL
      ? NO_FILE_STORAGE
      : stored
      ? "Accepted images saved in this browser."
      : "Images are available in this session only; local storage is full or unavailable.";
    setStatus([...errors, ...(images.length ? [saved] : [])].join(" "));
  }

  function remove(imageId: string) {
    const stored = updateJournal(trade.id, (current) => ({
      ...current,
      ...draft,
      images: current.images.filter((i) => i.id !== imageId),
    }));
    setStatus(stored || PERSONAL ? "Image removed." : `Image removed. ${SESSION_ONLY}`);
  }

  return (
    <>
      <StrategyEditor trade={trade} account={account} saveNotes={saveNotes} />
      <div className="jour-layout page-panel">
        <div>
          <TradeScreenshots
            images={entry.images}
            onAttach={attach}
            onRemove={remove}
            status={
              status ||
              (PERSONAL
                ? NO_FILE_STORAGE
                : storageAvailable
                ? "Images and notes remain in this browser only; no cloud upload."
                : "Local storage is unavailable; this session only.")
            }
          />
          <Card className="panel info-card page-panel">
            <h2>Journal notes</h2>
            <p>Document your setup, entry rationale, execution and lessons.</p>
            <Label htmlFor="tradeNotes" className="block">Trade notes</Label>
            <Textarea
              id="tradeNotes"
              className="mt-1.5 min-h-32"
              placeholder="What was your setup and trade rationale?"
              value={notes}
              onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
            />
            <Label htmlFor="tradeLesson" className="mt-4 block">
              Lessons & improvements
            </Label>
            <Textarea
              id="tradeLesson"
              className="mt-1.5 min-h-32"
              placeholder="What went well? What should change next time?"
              value={lesson}
              onChange={(e) => setDraft({ ...draft, lesson: e.target.value })}
            />
            <div className="journal-actions">
              <span className="muted" style={{ fontSize: 11 }}>
                {`Manual journal · ${journalKind(trade)} trade`}
              </span>
              <Button
                variant="primary"
                onClick={async () => {
                  const saved = await saveNotes();
                  setStatus(saved !== true ? saved : PERSONAL ? "Journal saved." : "Saved locally in this preview.");
                }}
              >
                Save journal
              </Button>
            </div>
          </Card>
        </div>
        <div>
          <TradeRiskForm key={trade.id} trade={trade} saveNotes={saveNotes} />
          <ExecutionDetails trade={trade} account={account} />
          <Card className="panel info-card page-panel">
            <h2>Automatic screenshots</h2>
            <p>
              Future optional capture on qualifying MT5 entry/exit execution events. Requires terminal-side capture and secure upload; not a
              feature of this preview.
            </p>
            <Badge label="Setup pending" tone="neutral" />
            {["Entry image", "Exit image"].map((title) => (
              <div key={title} className="step-box">
                <h3>{title}</h3>
                <p>Not captured</p>
              </div>
            ))}
          </Card>
        </div>
      </div>
    </>
  );
}

function StrategyEditor({ trade, account, saveNotes }: { trade: Trade; account: Account; saveNotes: SaveNotes }) {
  const { strategies, assignments } = useWorkspace();
  const [choice, setChoice] = useState<string | null>(null);
  const [status, setStatus] = useState(
    "Exactly one primary strategy counts toward performance. Changing this label does not change realized P&L.",
  );
  const value = choice ?? trade.strategyId ?? UNASSIGNED;

  async function save() {
    const notesStored = await saveNotes();
    const updated = "Primary strategy updated. Account and strategy analytics are recalculated.";
    if (PERSONAL) {
      const result = await saveAttribution(trade.id, value === UNASSIGNED ? null : value);
      if (!result.ok) return setStatus(result.error);
      setChoice(null);
      return setStatus(notesStored === true ? updated : `${updated} ${notesStored}`);
    }
    const stored = attributeTrade(trade.id, value === UNASSIGNED ? null : value);
    setChoice(null);
    setStatus(notesStored === true && stored ? updated : `${updated} ${SESSION_ONLY}`);
  }

  return (
    <Card className="panel strategy-tag-editor">
      <Label htmlFor="tradeStrategySelect">Primary trade strategy</Label>
      <div className="strat-actions">
        <NativeSelect
          id="tradeStrategySelect"
          value={value}
          onValueChange={setChoice}
          options={[
            { value: UNASSIGNED, label: "Unassigned / needs review" },
            // An archived strategy is offered only to the trade that already has it.
            ...strategies
              .filter((s) => !s.archivedAt || s.id === trade.strategyId)
              .map((s) => ({
                value: s.id,
                label: s.name + (s.archivedAt ? " (archived)" : isAssigned(assignments, s.id, account.id) ? " · assigned" : " · not currently assigned"),
              })),
          ]}
        />
        <Button size="small" variant="primary" onClick={save}>
          Save strategy
        </Button>
      </div>
      <div className="status-message" role="status">
        {status}
      </div>
    </Card>
  );
}

/** Two prices, or "Not supplied" when the source has neither. */
const pair = (a: number | undefined, b: number | undefined) =>
  a === undefined && b === undefined ? "Not supplied" : [a, b].map((v) => (v === undefined ? "—" : formatPrice(v))).join(" / ");

function ExecutionDetails({ trade, account }: { trade: Trade; account: Account }) {
  const { strategies } = useWorkspace();
  return (
    <Card className="panel info-card page-panel">
      <h2>Execution details</h2>
      <StatLine label="Trade date" value={trade.date} />
      <StatLine label="Account" value={account.label} />
      <StatLine label="Account number" value={`#${account.login}`} />
      <StatLine label="Direction" value={trade.direction} />
      <StatLine label="Strategy" value={strategyName(strategies, trade.strategyId)} />
      <StatLine label="Symbol" value={trade.symbol} />
      <StatLine label="Entry / exit price" value={pair(trade.entryPrice, trade.exitPrice)} />
      <StatLine label="Stop loss / take profit" value={pair(trade.stopLoss, trade.takeProfit)} />
      <StatLine label="Lot size" value={trade.lots === undefined ? "Not supplied" : formatNumber(trade.lots)} />
      {PERSONAL && <StatLine label="Open / close time" value={trade.openedAt || trade.closedAt ? [trade.openedAt, trade.closedAt].map((t) => (t ? manilaTime(t) : "—")).join(" / ") : "Not supplied"} />}
      {PERSONAL && <StatLine label="Commission / swap / other" value={costs(trade)} />}
      <StatLine label="Source" value={sourceLabel(trade)} />
    </Card>
  );
}

/** Each recorded cost, or "—" for one that was not supplied. */
const costs = (trade: Trade) =>
  trade.commission === undefined && trade.swap === undefined && trade.otherFees === undefined
    ? "Not supplied"
    : [trade.commission, trade.swap, trade.otherFees].map((v) => (v === undefined ? "—" : formatUsd(v))).join(" / ");

/** A short word for the journal footer; the full source is in the stat list. */
const journalKind = (trade: Trade) =>
  trade.source === "Manual" ? "manual" : trade.source === "Sync" ? "synced" : trade.source === "CSV" || trade.ticket ? "imported" : "synthetic";

function sourceLabel(trade: Trade): string {
  if (trade.source === "Manual") return "Manual entry";
  if (trade.source === "Sync") return "Broker sync";
  return trade.source === "CSV" || trade.ticket ? "CSV import · not verified" : "Synthetic data";
}
