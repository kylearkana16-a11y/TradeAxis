"use client";

import { SideBadge } from "@/components/common/side-badge";
import { SuccessCheck } from "@/components/ui/motion";
import { Label, Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useEffect, useState, type FormEvent } from "react";
import { Metric, MetricGrid } from "@/components/common/metrics";
import { PageFooter, PageHeader, StatLine } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { Account, JournalImage, Trade } from "@/lib/domain/types";
import { isAssigned, strategyName } from "@/lib/finance/attribution";
import { roundCents } from "@/lib/finance/money";
import { formatPlannedRr, parseTradeRisk, realizedR } from "@/lib/finance/r-multiple";
import { REALIZED_R_MISSING } from "@/lib/finance/trading";
import { accountCurrency } from "@/lib/finance/fx";
import { formatIn, formatNumber, formatPrice, formatR, toneOf } from "@/lib/format";
import { MAX_IMAGES, readTradeImages } from "@/lib/journal";
import { manilaTime } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { achievedRr, riskPercent, tradeOutcome } from "@/lib/trades/journal-figures";
import type { Completed } from "@/server/dal/files";
import { removeFileAction } from "@/server/actions/files";
import { callServer } from "@/state/saved-records";
import { saveJournalEntry } from "@/state/trading-saves";
import { safeReturnPath } from "@/state/use-open";
import { useQueryState } from "@/state/use-query-state";
import { attributeTrade, dropJournalImage, emptyJournal, newId, putJournalImage, saveTradeRisk, updateJournal, useWorkspace } from "@/state/workspace-store";
import { RemoveTradeButton, TradeCorrectionForm } from "./trade-correction-form";
import { NetCorrectionForm, riskDraftOf, RiskAnnotationFields, type RiskDraft } from "./trade-risk-form";
import { TradeScreenshots } from "./trade-screenshots";

const UNASSIGNED = "unassigned";
const SESSION_ONLY = "Saved for this session only; browser storage is unavailable or full.";
/** Personal mode (P2H): screenshots are stored privately and count toward the trade's limit. */
const STORED_FILES = "Screenshots are stored privately. Each is checked on the server before it shows as saved.";
const UNSAVED = "You have unsaved journal changes. Leave without saving?";

function returnLabel(path: string) {
  if (path.startsWith("/calendar/")) return "daily overview";
  if (path.startsWith("/strategies/")) return "strategy";
  return path.startsWith("/accounts/") ? "account" : "trade history";
}

export function TradeDetailView({ tradeId }: { tradeId: string }) {
  const { accounts, nativeTrades, trades: reported, reportingCurrency } = useWorkspace();
  const [params] = useQueryState();
  const [correcting, setCorrecting] = useState(false);
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  // The trade as recorded, in its account's currency (P2G-R); its reporting-currency equivalent is shown beside it.
  const found = nativeTrades.find((t) => t.id === tradeId);
  const account = accounts.find((a) => a.id === found?.account);
  const trade = found && account ? { ...found, currency: accountCurrency(account) } : undefined;
  const converted = reported.find((t) => t.id === tradeId);
  const equivalent = trade && trade.currency !== reportingCurrency
    ? converted?.fx?.status === "converted" ? `${formatIn(converted.net, reportingCurrency, true)} in ${reportingCurrency} · rate of ${converted.fx.date}` : `Not converted to ${reportingCurrency}: no rate for ${trade.date}`
    : null;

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
      <ButtonLink
        size="small"
        className="back-button"
        href={back}
        onClick={(e) => {
          if (dirty && !window.confirm(UNSAVED)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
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
        <TradeCorrectionForm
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
        <Metric label="Net realized P&L" value={formatIn(trade.net, trade.currency, true)} hint={`${trade.currency} · after costs${equivalent ? ` · ${equivalent}` : ""}`} tone={toneOf(trade.net)} />
        <Metric label="Gross realized P&L" value={formatIn(gross, trade.currency, true)} hint="Before fees" tone={toneOf(gross)} />
        <Metric label="Execution costs" value={formatIn(trade.fees, trade.currency)} hint="Recorded fees" />
        <Metric
          label="Realized R"
          value={formatR(r)}
          hint="Net P&L ÷ initial risk"
          tone={toneOf(r)}
          context={r === null ? "Initial risk not provided" : `${formatIn(trade.initialRisk, trade.currency)} initial risk`}
        />
      </MetricGrid>
      <EditJournal key={trade.id} trade={trade} account={account} onDirty={setDirty} />
      <PageFooter>{PERSONAL ? "TradeAxis · Saved trade journal with private screenshots." : "TradeAxis · Browser-only journal demo."}</PageFooter>
    </>
  );
}

interface JournalForm extends RiskDraft {
  strategy: string;
  notes: string;
  lesson: string;
  improvements: string;
}

/**
 * The unified Edit Journal form (P2F-R): read-only trade information, editable annotations, screenshots and one Save Journal. Saving
 * writes strategy, notes, lessons, improvements and risk annotations together, and never an execution value.
 */
function EditJournal({ trade, account, onDirty }: { trade: Trade; account: Account; onDirty: (dirty: boolean) => void }) {
  const { journal, storageAvailable, strategies, assignments } = useWorkspace();
  const entry = journal[trade.id] ?? emptyJournal;
  const saved: JournalForm = {
    strategy: trade.strategyId ?? UNASSIGNED,
    notes: entry.notes,
    lesson: entry.lesson,
    improvements: entry.improvements ?? "",
    ...riskDraftOf(trade),
  };
  const [edits, setEdits] = useState<JournalForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ error: false, text: "" });
  const [imageStatus, setImageStatus] = useState("");
  const form = edits ?? saved;
  const dirty = edits !== null && (Object.keys(saved) as (keyof JournalForm)[]).some((k) => edits[k] !== saved[k]);

  useEffect(() => {
    onDirty(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirty]);

  const set = (patch: Partial<JournalForm>) => {
    setEdits({ ...form, ...patch });
    setMessage({ error: false, text: "" });
  };
  const text = (key: "notes" | "lesson" | "improvements") => ({
    value: form[key],
    disabled: saving,
    onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }),
  });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (!dirty) return setMessage({ error: false, text: "No changes to save." });
    const risk = parseTradeRisk(form);
    if ("error" in risk) return setMessage({ error: true, text: risk.error });
    const strategyId = form.strategy === UNASSIGNED ? null : form.strategy;
    setSaving(true);
    setMessage({ error: false, text: "Saving…" });
    if (PERSONAL) {
      const result = await saveJournalEntry(trade.id, form, strategyId);
      setSaving(false);
      if (!result.ok) return setMessage({ error: true, text: `Not saved. ${result.error}` });
    } else {
      // Demo: browser storage. A net correction made separately is kept.
      const stored = [
        updateJournal(trade.id, (current) => ({ ...current, notes: form.notes, lesson: form.lesson, improvements: form.improvements })),
        attributeTrade(trade.id, strategyId),
        saveTradeRisk(trade.id, { ...risk.risk, ...(trade.recordedNet !== undefined && { net: trade.net }) }),
      ].every(Boolean);
      setSaving(false);
      if (!stored) {
        setEdits(null);
        return setMessage({ error: true, text: SESSION_ONLY });
      }
    }
    setEdits(null);
    setMessage({ error: false, text: PERSONAL ? "Journal saved." : "Saved locally in this preview." });
  }

  async function attach(files: File[], category: string) {
    const { images, errors } = await readTradeImages(files, { category, room: MAX_IMAGES - entry.images.length, newId });
    const stored = updateJournal(trade.id, (current) => ({ ...current, images: [...current.images, ...images].slice(0, MAX_IMAGES) }));
    const note = stored ? "Accepted images saved in this browser." : "Images are available in this session only; local storage is full or unavailable.";
    setImageStatus([...errors, ...(images.length ? [note] : [])].join(" "));
  }

  /** P2H: shown only after the server validated the stored file and saved its link. Notes being edited stay as they are. */
  function stored(result: Completed) {
    if (result.purpose !== "journal") return;
    putJournalImage(result.tradeId, result.image);
    setImageStatus(`Saved: ${result.image.name}.`);
  }

  async function remove(image: JournalImage) {
    if (!PERSONAL) {
      const kept = updateJournal(trade.id, (current) => ({ ...current, images: current.images.filter((i) => i.id !== image.id) }));
      return setImageStatus(kept ? "Image removed." : `Image removed. ${SESSION_ONLY}`);
    }
    if (!image.fileId || !window.confirm(`Remove ${image.name} from this trade? The stored file is deleted. Notes, strategy, risk and P&L do not change.`)) return;
    setImageStatus("Removing…");
    const result = await callServer(() => removeFileAction(image.fileId!));
    if (!result.ok) return setImageStatus(`Not removed. ${result.error}`);
    dropJournalImage(trade.id, image.fileId);
    setImageStatus(result.data.objectRemoved ? "Image removed." : "Image removed from the trade. Deleting the stored file is queued and will be retried.");
  }

  return (
    <div className="jour-layout page-panel">
      <div>
        <Card className="panel info-card">
          <h2>Edit journal</h2>
          <p>Strategy, notes, lessons and risk annotations. Execution values come from the trade record and cannot be changed here.</p>
          <form onSubmit={submit} autoComplete="off" noValidate aria-label="Edit journal">
            <Label htmlFor="tradeStrategySelect" className="block">Primary trade strategy</Label>
            <NativeSelect
              id="tradeStrategySelect"
              className="mt-1.5"
              value={form.strategy}
              disabled={saving}
              onValueChange={(strategy) => set({ strategy })}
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
            <span className="help muted" style={{ fontSize: 11 }}>
              Exactly one primary strategy counts toward performance. Changing it does not change realized P&L.
            </span>
            <Label htmlFor="tradeNotes" className="mt-4 block">Trade notes</Label>
            <Textarea id="tradeNotes" className="mt-1.5 min-h-28" placeholder="What was your setup and trade rationale?" {...text("notes")} />
            <Label htmlFor="tradeLesson" className="mt-4 block">Lessons learned</Label>
            <Textarea id="tradeLesson" className="mt-1.5 min-h-24" placeholder="What went well? What went wrong?" {...text("lesson")} />
            <Label htmlFor="tradeImprovements" className="mt-4 block">Improvements</Label>
            <Textarea id="tradeImprovements" className="mt-1.5 min-h-24" placeholder="What will you change next time?" {...text("improvements")} />
            <h3 className="mt-4">Risk annotations</h3>
            <RiskAnnotationFields draft={form} disabled={saving} currency={trade.currency} mt5Risk={trade.riskSource === "mt5" ? trade.initialRisk : null} onChange={(risk) => set(risk)} />
            <div className="journal-actions">
              <span role={message.error ? "alert" : "status"} className={`notice-result text-xs ${message.error ? "text-negative" : "text-muted-foreground"}`}>
                {!message.error && message.text === "Journal saved." && !dirty && <SuccessCheck size={16} />}
                {message.text || (dirty ? "Unsaved changes." : `${journalKind(trade)} trade · execution values are protected`)}
              </span>
              <div className="strat-actions">
                <Button
                  type="button"
                  disabled={saving || !dirty}
                  onClick={() => {
                    setEdits(null);
                    setMessage({ error: false, text: "Changes discarded." });
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" busy={saving}>
                  {saving ? "Saving…" : "Save journal"}
                </Button>
              </div>
            </div>
          </form>
        </Card>
        <TradeScreenshots
          tradeId={trade.id}
          images={entry.images}
          captureNotes={entry.captureNotes}
          onAttach={attach}
          onRemove={remove}
          onStored={PERSONAL ? stored : undefined}
          status={
            imageStatus ||
            (PERSONAL
              ? STORED_FILES
              : storageAvailable
              ? "Images and notes remain in this browser only; no cloud upload."
              : "Local storage is unavailable; this session only.")
          }
        />
      </div>
      <div>
        <TradeInformation trade={trade} account={account} />
        <RiskCalculations trade={trade} account={account} />
        {trade.source !== "Manual" && <NetCorrectionForm trade={trade} />}
        <AutomaticScreenshots account={account} />
      </div>
    </div>
  );
}

/** Two prices, or "Not supplied" when the source has neither. */
const pair = (a: number | undefined, b: number | undefined) =>
  a === undefined && b === undefined ? "Not supplied" : [a, b].map((v) => (v === undefined ? "—" : formatPrice(v))).join(" / ");

/** Whether this account captures its charts. It is switched on and off only in the account's Connection tab. */
function AutomaticScreenshots({ account }: { account: Account }) {
  const capture = account.connection?.capture;
  const on = capture?.enabled ? [capture.entry && "entry", capture.exit && "exit"].filter(Boolean).join(" and ") : "";
  return (
    <Card className="panel info-card page-panel">
      <h2>Automatic screenshots</h2>
      <p>
        {on
          ? `On for ${on}. A captured chart appears under Trade screenshots; when MT5 could not capture it, the reason is written there.`
          : account.connection?.method === "agent"
            ? "Off for this account. Trades made while it is off get no automatic chart."
            : "Only for accounts synchronized by TradeAxis Connector. Upload charts by hand under Trade screenshots."}
      </p>
      {account.connection?.method === "agent" && <ButtonLink size="small" href={`/accounts/${account.id}?tab=connection`}>Screenshot settings <Glyph char="›" /></ButtonLink>}
    </Card>
  );
}

/** Read-only execution record. Nothing here is edited by Save Journal. */
function TradeInformation({ trade, account }: { trade: Trade; account: Account }) {
  const { strategies } = useWorkspace();
  const gross = trade.fees === null ? null : roundCents(trade.net + trade.fees);
  return (
    <Card className="panel info-card">
      <h2>Trade information</h2>
      <StatLine label="Trading account" value={`${account.label} · #${account.login}`} />
      <StatLine label="Broker / server" value={account.server || "Not supplied"} />
      <StatLine label="Trade ID" value={trade.id} />
      <StatLine label="Broker ticket" value={trade.ticket ?? "Not supplied"} />
      <StatLine label="Instrument" value={trade.symbol} />
      <StatLine label="Direction" value={<SideBadge side={trade.direction} />} />
      <StatLine label="Position volume" value={trade.lots === undefined ? "Not supplied" : `${formatNumber(trade.lots)} lots`} />
      <StatLine
        label="Open / close time"
        value={trade.openedAt || trade.closedAt ? [trade.openedAt, trade.closedAt].map((t) => (t ? manilaTime(t) : "—")).join(" / ") : `Closed ${trade.date}`}
      />
      <StatLine label="Entry / exit price" value={pair(trade.entryPrice, trade.exitPrice)} />
      <StatLine label="Original SL / TP" value={pair(trade.stopLoss, trade.takeProfit)} />
      <StatLine label="Commission / swap / other" value={costs(trade)} />
      <StatLine label="Execution costs" value={formatIn(trade.fees, trade.currency)} />
      <StatLine label="Gross P&L" value={formatIn(gross, trade.currency, true)} tone={toneOf(gross)} />
      <StatLine label="Net P&L" value={formatIn(trade.net, trade.currency, true)} tone={toneOf(trade.net)} />
      <StatLine label="Outcome" value={tradeOutcome(trade.net)} />
      <StatLine label="Strategy" value={strategyName(strategies, trade.strategyId)} />
      <StatLine label="Source" value={sourceLabel(trade)} />
    </Card>
  );
}

/** Automatic risk and R figures from the saved values. A missing initial risk is N/A, never 0R and never inferred from the result. */
function RiskCalculations({ trade, account }: { trade: Trade; account: Account }) {
  const r = realizedR(trade);
  const achieved = achievedRr(trade);
  const percent = riskPercent(trade, account);
  return (
    <Card className="panel info-card page-panel">
      <h2>Risk & realized R</h2>
      <StatLine label={trade.riskSource === "mt5" ? "Initial risk (MT5 at entry)" : "Initial risk"} value={trade.initialRisk ? formatIn(trade.initialRisk, trade.currency) : "N/A"} />
      <StatLine label="Risk % of account size" value={percent === null ? "N/A" : `${formatNumber(Number(percent.toFixed(2)))}%`} />
      <StatLine label="Planned RR" value={formatPlannedRr(trade.plannedRr)} />
      <StatLine label="Achieved RR" value={achieved === null ? "N/A" : `1:${formatNumber(Number(achieved.toFixed(2)))}`} />
      <StatLine label="Realized R" value={r === null ? REALIZED_R_MISSING : formatR(r)} tone={toneOf(r)} />
      <StatLine label="Net realized P&L" value={formatIn(trade.net, trade.currency, true)} tone={toneOf(trade.net)} />
    </Card>
  );
}

/** Each recorded cost, or "—" for one that was not supplied. */
const costs = (trade: Trade) =>
  trade.commission === undefined && trade.swap === undefined && trade.otherFees === undefined
    ? "Not supplied"
    : [trade.commission, trade.swap, trade.otherFees].map((v) => (v === undefined ? "—" : formatIn(v, trade.currency))).join(" / ");

/** A short word for the journal footer; the full source is in the stat list. */
const journalKind = (trade: Trade) =>
  trade.source === "Manual" ? "Historical manual" : trade.source === "Sync" ? "Synced" : trade.source === "CSV" || trade.ticket ? "Imported" : PERSONAL ? "Saved" : "Synthetic";

function sourceLabel(trade: Trade): string {
  if (trade.source === "Manual") return "Manual entry (historical)";
  if (trade.source === "Sync") return "Broker sync";
  return trade.source === "CSV" || trade.ticket ? "CSV import · not verified" : PERSONAL ? "Saved record" : "Synthetic data";
}
