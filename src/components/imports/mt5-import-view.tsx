"use client";

import { useEffect, useMemo, useState } from "react";
import { accountOptions } from "@/components/common/filters";
import { DataTable, type Column } from "@/components/common/data-table";
import { Badge, DetailPair, Notice, PageFooter, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Checkbox, Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { isActive } from "@/lib/domain/types";
import { formatMoney, plural, toneOf } from "@/lib/format";
import {
  DEAL_FIELDS,
  dealMappingError,
  type DateOrder,
  type DealMapping,
  type DecimalMark,
  MAX_MT5_MB,
  MAX_MT5_ROWS,
  NY_CLOSE_ZONE,
  readMt5File,
  readTable,
  type SerializedReview,
  suggestDealMapping,
  suggestDecimal,
  suggestHeaderLine,
} from "@/lib/mt5-import";
import { centsText, signedCents } from "@/lib/trades/manual-trade";
import { confirmImportAction, listImportsAction, previewImportAction } from "@/server/actions/imports";
import { callServer } from "@/state/saved-records";
import { putSavedTrades, useWorkspace } from "@/state/workspace-store";

type Position = SerializedReview["positions"][number];
type Line = SerializedReview["lines"][number];
type Preview = Extract<Awaited<ReturnType<typeof previewImportAction>>, { ok: true }>["data"];
type History = Extract<Awaited<ReturnType<typeof listImportsAction>>, { ok: true }>["data"];
type Filter = "all" | "new" | "duplicate" | "ambiguous" | "other";

const STATUS: Record<Position["status"], { label: string; tone: "received" | "neutral" | "pending" | "breached" }> = {
  new: { label: "New", tone: "received" },
  duplicate: { label: "Duplicate", tone: "neutral" },
  ambiguous: { label: "Possible match", tone: "pending" },
  open: { label: "Still open", tone: "neutral" },
  incomplete: { label: "Incomplete", tone: "pending" },
  invalid: { label: "Invalid", tone: "breached" },
};
const LINE_LABEL: Partial<Record<Line["outcome"], string>> = { invalid: "Invalid", balance: "Balance operation", canceled: "Canceled", duplicate: "Repeated" };
const VISIBLE = 100;
// Browsers list canonical zones only; Chrome omits plain UTC, which some broker servers use, so it is always offered first.
const ZONES = (() => {
  try {
    return ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];
  } catch {
    return ["UTC"];
  }
})();

interface Staged {
  name: string;
  text: string;
  headerLine: number;
  mapping: DealMapping;
  decimal: DecimalMark;
}

const costsOf = (p: Position) => {
  const t = p.trade;
  if (!t) return "—";
  const cents = [t.commission, t.swap, t.fees ?? "0"].reduce((total, v) => total + (signedCents(v) ?? 0), 0);
  return centsText(cents);
};

export function Mt5ImportView() {
  const { accounts } = useWorkspace();
  const [accountId, setAccountId] = useState("");
  const [timeZone, setTimeZone] = useState("");
  const [dateOrder, setDateOrder] = useState<DateOrder>("ymd");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [busy, setBusy] = useState<"" | "reading" | "checking" | "importing">("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [decisions, setDecisions] = useState<Record<string, "import" | "keep">>({});
  const [confirmed, setConfirmed] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [history, setHistory] = useState<History | null>(null);

  const account = accounts.find((a) => a.id === accountId);
  const table = useMemo(() => (staged ? readTable(staged.text, staged.headerLine) : null), [staged]);
  const headers = table && !("error" in table) ? table.headers : [];
  const mappingProblem = staged && headers.length ? dealMappingError(staged.mapping, headers.length) : null;

  async function refreshHistory() {
    const answer = await callServer(() => listImportsAction());
    if (answer.ok) setHistory(answer.data);
  }
  useEffect(() => {
    let live = true;
    void callServer(() => listImportsAction()).then((answer) => {
      if (live && answer.ok) setHistory(answer.data);
    });
    return () => {
      live = false;
    };
  }, []);

  // Any change to the file, its settings or the account discards the preview, so a confirmation never carries over.
  const reset = () => {
    setPreview(null);
    setDecisions({});
    setConfirmed(false);
    setFilter("all");
  };

  async function choose(input: HTMLInputElement) {
    const source = input.files?.[0];
    if (!source) return;
    input.value = "";
    setBusy("reading");
    setResult("");
    reset();
    const read = await readMt5File(source);
    setBusy("");
    if ("error" in read) {
      setError(`${source.name}: ${read.error}`);
      setStaged(null);
      return;
    }
    const headerLine = suggestHeaderLine(read.text);
    const found = readTable(read.text, headerLine);
    setError("error" in found ? `${source.name}: ${found.error}` : "");
    setStaged({
      name: source.name,
      text: read.text,
      headerLine,
      mapping: suggestDealMapping("error" in found ? [] : found.headers),
      decimal: suggestDecimal("error" in found ? "," : found.delimiter),
    });
  }

  const request = () =>
    staged && {
      accountId,
      fileName: staged.name,
      text: staged.text,
      mapping: staged.mapping,
      options: { headerLine: staged.headerLine, timeZone, dateOrder, decimal: staged.decimal },
    };

  async function check() {
    const body = request();
    if (!body) return;
    setBusy("checking");
    setError("");
    reset();
    const answer = await callServer(() => previewImportAction(body));
    setBusy("");
    if (answer.ok) setPreview(answer.data);
    else setError(answer.error);
  }

  async function confirm() {
    const body = request();
    if (!body || !preview) return;
    setBusy("importing");
    setError("");
    const answer = await callServer(() => confirmImportAction(body, preview.digest, decisions));
    setBusy("");
    if (!answer.ok) {
      setError(answer.error);
      if (answer.code === "changed") reset();
      return;
    }
    putSavedTrades(answer.data.trades);
    const c = answer.data.counts;
    setResult(
      [
        `${plural(c.imported, "trade")} imported into ${preview.account.label}.`,
        c.duplicate ? `${plural(c.duplicate, "duplicate")} skipped.` : "",
        c.keptManual ? `${`${c.keptManual} possible match${c.keptManual === 1 ? "" : "es"}`} kept as the existing manual trade.` : "",
        c.open + c.incomplete + c.invalidPositions ? `${plural(c.open + c.incomplete + c.invalidPositions, "position")} not imported.` : "",
        c.invalidRows ? `${plural(c.invalidRows, "invalid row")}.` : "",
        c.balance ? `${plural(c.balance, "balance operation")} left out of trades and Finances.` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    setStaged(null);
    reset();
    void refreshHistory();
  }

  const positions = preview?.review.positions ?? [];
  const count = (status: Position["status"]) => positions.filter((p) => p.status === status).length;
  const shown = positions.filter((p) =>
    filter === "all" ? true : filter === "other" ? ["open", "incomplete", "invalid"].includes(p.status) : p.status === filter,
  );
  const lineIssues = (preview?.review.lines ?? []).filter((l) => l.position === null || l.outcome === "duplicate" && !positions.some((p) => p.lines.includes(l.line)));
  const ambiguous = positions.filter((p) => p.status === "ambiguous");
  const undecided = ambiguous.filter((p) => !decisions[p.key]).length;
  const toImport = count("new") + ambiguous.filter((p) => decisions[p.key] === "import").length;
  const currency = preview?.account.currency ?? account?.currency ?? "USD";
  const money = (text: string | null | undefined) => (text ? formatMoney(Number(text), currency, true) : "N/A");

  const positionColumns: Column<Position>[] = [
    { header: "Status", cell: (p) => <Badge {...STATUS[p.status]} /> },
    { header: "Position", tone: () => "ticket-id", cell: (p) => p.position },
    { header: "Symbol", cell: (p) => p.symbol },
    { header: "Side", cell: (p) => p.trade?.direction ?? "—" },
    { header: "Closed (day)", cell: (p) => p.trade?.tradingDay ?? "—" },
    { header: "Lots", numeric: true, cell: (p) => p.trade?.lots ?? "—" },
    { header: "Entry", numeric: true, cell: (p) => p.trade?.entryPrice ?? "—" },
    { header: "Exit", numeric: true, cell: (p) => p.trade?.exitPrice ?? "—" },
    { header: "S / L", numeric: true, cell: (p) => (p.trade ? (p.trade.stopLoss ?? "N/A") : "—") },
    { header: "Costs", numeric: true, cell: (p) => costsOf(p) },
    { header: `Net P&L (${currency})`, numeric: true, tone: (p) => toneOf(p.trade ? Number(p.trade.recordedNet) : null), cell: (p) => (p.trade ? money(p.trade.recordedNet) : "—") },
    { header: "Deals", numeric: true, cell: (p) => p.deals.length },
    {
      header: "Decision",
      cell: (p) =>
        p.status === "ambiguous" ? (
          <NativeSelect
            aria-label={`Decision for position ${p.position}`}
            value={decisions[p.key] ?? ""}
            options={[
              { value: "", label: "Choose" },
              { value: "keep", label: "Keep manual trade" },
              { value: "import", label: "Import separately" },
            ]}
            onValueChange={(v) => {
              setConfirmed(false);
              setDecisions((d) => {
                const next = { ...d };
                if (v === "keep" || v === "import") next[p.key] = v;
                else delete next[p.key];
                return next;
              });
            }}
          />
        ) : (
          "—"
        ),
    },
    { header: "Note", tone: () => "import-note", cell: (p) => p.note || "—" },
  ];
  const lineColumns: Column<Line>[] = [
    { header: "Line", cell: (l) => l.line },
    { header: "Result", cell: (l) => LINE_LABEL[l.outcome] ?? l.outcome },
    { header: "Detail", tone: () => "import-note", cell: (l) => l.message || "—" },
  ];
  const historyColumns: Column<History[number]>[] = [
    { header: "Imported", cell: (h) => (h.confirmedAt ?? h.createdAt).slice(0, 16).replace("T", " ") + " UTC" },
    { header: "Account", cell: (h) => accounts.find((a) => a.id === h.accountId)?.label ?? "—" },
    { header: "File", tone: () => "ticket-id", cell: (h) => h.fileName },
    { header: "Trades added", numeric: true, cell: (h) => h.counts.imported ?? 0 },
    { header: "Duplicates", numeric: true, cell: (h) => h.counts.duplicate ?? 0 },
    { header: "Not imported", numeric: true, cell: (h) => (h.counts.open ?? 0) + (h.counts.incomplete ?? 0) + (h.counts.invalidPositions ?? 0) + (h.counts.invalidRows ?? 0) },
    { header: "Balance rows", numeric: true, cell: (h) => h.counts.balance ?? 0 },
  ];

  const canCheck = Boolean(staged && account && timeZone && headers.length && !mappingProblem && !busy);

  return (
    <>
      <PageHeader title="Imports" description="MT5 deal history, reviewed before anything is saved." />
      <Card className="panel info-card">
        <h2>MT5 deal history import</h2>
        <p>One row per deal. TradeAxis groups deals by position and saves each closed position as one trade, with its deals.</p>
        <DetailPair label="1. Upload" value="CSV of MT5 deals" />
        <DetailPair label="2. Map" value="Columns, time zone, number format" />
        <DetailPair label="3. Review" value="New, duplicate, invalid, possible matches" />
        <DetailPair label="4. Import" value="Only after your confirmation" />
        <Notice className="import-notice">
          MT5 itself saves history as HTML or PDF; a CSV comes from your broker or a spreadsheet. Check the suggested columns. Initial risk,
          equity and screenshots are not in a deal history: realized R stays N/A until you enter the risk in the Journal.
        </Notice>
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Choose file" />
        <div className="cert-form-grid">
          <Field label="Destination account" htmlFor="importAccount">
            <NativeSelect
              id="importAccount"
              value={accountId}
              options={[{ value: "", label: "Select an account" }, ...accountOptions(accounts.filter(isActive))]}
              onValueChange={(v) => {
                setAccountId(v);
                reset();
              }}
            />
          </Field>
          <Field label="CSV file" htmlFor="importFile" help={`.csv · up to ${MAX_MT5_MB} MB and ${MAX_MT5_ROWS.toLocaleString("en-US")} deals.`}>
            <Input id="importFile" type="file" accept=".csv,text/csv" disabled={Boolean(busy)} onChange={(e) => choose(e.currentTarget)} />
          </Field>
          {account && (
            <span className="report-status full">{`${account.label} · login ${account.login} · ${account.server} · amounts read in ${account.currency ?? "USD"}`}</span>
          )}
          {busy && (
            <span className="report-status full" role="status" aria-live="polite">
              {busy === "reading" ? "Reading the file…" : busy === "checking" ? "Checking every row on the server…" : "Importing in one transaction…"}
            </span>
          )}
          {error && (
            <span className="profile-status full" role="alert">
              {error}
            </span>
          )}
          {result && (
            <div className="full import-result" role="status">
              <span>{result}</span>
              <ButtonLink size="small" href="/journal">
                Open Journal
              </ButtonLink>
            </div>
          )}
        </div>
      </Card>
      {staged && (
        <Card className="panel page-panel">
          <PanelHead title="Map columns" description={`${staged.name}${headers.length ? ` · ${plural(table && !("error" in table) ? table.rows.length : 0, "row")}` : ""}`}>
            <Button
              size="small"
              disabled={busy === "importing"}
              onClick={() => {
                setStaged(null);
                reset();
                setError("");
              }}
            >
              Discard file
            </Button>
          </PanelHead>
          <div className="portfolio-report-options">
            <Field label="Column names on line" htmlFor="map-header">
              <Input
                id="map-header"
                type="number"
                min={1}
                value={staged.headerLine}
                onChange={(e) => {
                  const headerLine = Number(e.currentTarget.value) || 1;
                  const found = readTable(staged.text, headerLine);
                  reset();
                  setStaged({ ...staged, headerLine, mapping: suggestDealMapping("error" in found ? [] : found.headers) });
                }}
              />
            </Field>
            <Field label="Broker server time zone" htmlFor="map-zone">
              <NativeSelect
                id="map-zone"
                value={timeZone}
                options={[
                  { value: "", label: "Select the server time zone" },
                  { value: NY_CLOSE_ZONE, label: "New York close (UTC+2 winter, UTC+3 US summer)" },
                  ...ZONES.map((z) => ({ value: z, label: z })),
                ]}
                onValueChange={(v) => {
                  setTimeZone(v);
                  reset();
                }}
              />
            </Field>
            <Field label="Date order" htmlFor="map-dates">
              <NativeSelect
                id="map-dates"
                value={dateOrder}
                options={[
                  { value: "ymd", label: "Year.month.day (MT5)" },
                  { value: "dmy", label: "Day.month.year" },
                  { value: "mdy", label: "Month/day/year" },
                ]}
                onValueChange={(v) => {
                  setDateOrder(v as DateOrder);
                  reset();
                }}
              />
            </Field>
            <Field label="Decimal mark" htmlFor="map-decimal">
              <NativeSelect
                id="map-decimal"
                value={staged.decimal}
                options={[
                  { value: ".", label: "Point (1234.56)" },
                  { value: ",", label: "Comma (1234,56)" },
                ]}
                onValueChange={(v) => {
                  reset();
                  setStaged({ ...staged, decimal: v === "," ? "," : "." });
                }}
              />
            </Field>
            {DEAL_FIELDS.map((f) => (
              <Field key={f.key} label={f.required ? f.label : `${f.label} (optional)`} htmlFor={`map-${f.key}`}>
                <NativeSelect
                  id={`map-${f.key}`}
                  value={staged.mapping[f.key] ?? ""}
                  options={[
                    { value: "", label: f.required ? "Select a column" : "Not in this file" },
                    ...headers.map((h, i) => ({ value: String(i), label: `${i + 1}. ${h || "(no name)"}` })),
                  ]}
                  onValueChange={(v) => {
                    reset();
                    setStaged({ ...staged, mapping: { ...staged.mapping, [f.key]: v === "" ? null : Number(v) } });
                  }}
                />
              </Field>
            ))}
            {table && "error" in table && <span className="profile-status full">{table.error}</span>}
            {mappingProblem && <span className="report-status full">{mappingProblem}</span>}
            {table && !("error" in table) && table.stoppedAt && (
              <span className="report-status full">{`The table ends before line ${table.stoppedAt}, which starts another section.`}</span>
            )}
            <div className="report-actions full">
              <Button variant="primary" disabled={!canCheck} onClick={check}>
                {busy === "checking" ? "Checking…" : "Preview import"}
              </Button>
            </div>
          </div>
        </Card>
      )}
      {preview && staged && (
        <Card className="panel page-panel">
          <PanelHead
            title="Preview and review"
            description={`${preview.account.label} · ${plural(preview.review.counts.rows, "row")}. Nothing is saved until you confirm. Recorded trades are never changed.`}
          />
          <div className="import-tabs">
            <Tabs
              label="Review filter"
              value={filter}
              onChange={setFilter}
              items={[
                ["all", `All ${positions.length}`],
                ["new", `New ${count("new")}`],
                ["duplicate", `Duplicates ${count("duplicate")}`],
                ["ambiguous", `Possible matches ${count("ambiguous")}`],
                ["other", `Not imported ${count("open") + count("incomplete") + count("invalid")}`],
              ]}
            />
          </div>
          <DataTable columns={positionColumns} rows={shown.slice(0, VISIBLE)} rowKey={(p) => p.key} empty="No positions with this status." />
          {shown.length > VISIBLE && <p className="muted">{`Showing the first ${VISIBLE} of ${shown.length} positions.`}</p>}
          {lineIssues.length > 0 && (
            <>
              <PanelHead title="Rows that are not trades" description="Invalid rows, balance operations and canceled deals are never imported as trades." />
              <DataTable columns={lineColumns} rows={lineIssues.slice(0, VISIBLE)} rowKey={(l) => String(l.line)} empty="" />
            </>
          )}
          <div className="import-confirm">
            {undecided > 0 && <p className="muted">{`Choose a decision for ${`${undecided} possible match${undecided === 1 ? "" : "es"}`}.`}</p>}
            <label className="switch">
              <Checkbox checked={confirmed} disabled={undecided > 0 || busy === "importing"} onChange={(e) => setConfirmed(e.target.checked)} />
              {`I reviewed this preview and want to add ${plural(toImport, "trade")} to ${preview.account.label} (login ${preview.account.login})`}
            </label>
            <div className="report-actions">
              <Button variant="primary" disabled={!confirmed || undecided > 0 || Boolean(busy)} onClick={confirm}>
                {busy === "importing" ? "Importing…" : `Import ${plural(toImport, "trade")}`}
              </Button>
              <Button disabled={busy === "importing"} onClick={reset}>
                Cancel
              </Button>
            </div>
            <p className="muted">Imported trades start Unassigned, with no initial risk, and appear in the Journal.</p>
          </div>
        </Card>
      )}
      <Card className="panel page-panel">
        <PanelHead title="Import history" />
        {history === null ? (
          <p className="muted">Loading import history…</p>
        ) : (
          <DataTable columns={historyColumns} rows={history} rowKey={(h) => h.id} empty="No imports yet." />
        )}
      </Card>
      <PageFooter>Imported trades are saved in your private workspace.</PageFooter>
    </>
  );
}
