"use client";

import { SideBadge } from "@/components/common/side-badge";
import { useEffect, useMemo, useState } from "react";
import { DataTable, type Column } from "@/components/common/data-table";
import { Badge, DetailPair, PageFooter, PageHeader, PanelHead, Tabs } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Checkbox, Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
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
import {
  CSV_WITHOUT_ACCOUNT,
  csvAccount,
  detectAccount,
  FILE_TYPES,
  formatOfName,
  MAX_REPORT_BYTES,
  MAX_REPORT_MB,
  type Mt5Report,
  parseReport,
  type ReportFormat,
} from "@/lib/mt5-report";
import { centsText, signedCents } from "@/lib/trades/manual-trade";
import { listImportsAction } from "@/server/actions/imports";
import type { ImportPreview, ImportSaved } from "@/server/import-run";
import { sendImport } from "@/lib/import-transfer";
import { callServer } from "@/state/saved-records";
import { putSaved, putSavedTrades, useWorkspace } from "@/state/workspace-store";

type Position = SerializedReview["positions"][number];
type Line = SerializedReview["lines"][number];
type Preview = ImportPreview;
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
const LINE_LABEL: Partial<Record<Line["outcome"], string>> = {
  invalid: "Invalid", balance: "Balance operation", canceled: "Canceled", duplicate: "Repeated", open: "Still open",
};
const FORMAT_LABEL: Record<ReportFormat, string> = { html: "HTML", xlsx: "Open XML (.xlsx)", xml: "XML Spreadsheet" };
const VISIBLE = 100;
// Browsers list canonical zones only; Chrome omits plain UTC, which some broker servers use, so it is always offered first.
const ZONES = (() => {
  try {
    return ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];
  } catch {
    return ["UTC"];
  }
})();

interface CsvStaged {
  kind: "csv";
  name: string;
  text: string;
  headerLine: number;
  mapping: DealMapping;
  decimal: DecimalMark;
}
/** P2I-R: a native MT5 report, sent to the server as its own bytes and read again there. */
interface ReportStaged {
  kind: "report";
  name: string;
  format: ReportFormat;
  data: Uint8Array;
  report: Mt5Report;
}
type Staged = CsvStaged | ReportStaged;

const costsOf = (p: Position) => {
  const t = p.trade;
  if (!t) return "—";
  const cents = [t.commission, t.swap, t.fees ?? "0"].reduce((total, v) => total + (signedCents(v) ?? 0), 0);
  return centsText(cents);
};

export function Mt5ImportView() {
  const { accounts } = useWorkspace();
  const [zoneChoice, setTimeZone] = useState("");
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

  const csv = staged?.kind === "csv" ? staged : null;
  const report = staged?.kind === "report" ? staged : null;
  const table = useMemo(() => (csv ? readTable(csv.text, csv.headerLine) : null), [csv]);
  const headers = table && !("error" in table) ? table.headers : [];
  const mappingProblem = csv && headers.length ? dealMappingError(csv.mapping, headers.length) : null;
  // P2I-R2: the file names its account; it is found among this workspace's accounts here for display and again on the server.
  const named = report ? report.report.account : csv ? csvAccount(csv.text, csv.headerLine) : null;
  const detection = named ? detectAccount(named, accounts.map((a) => ({ ...a, archived: Boolean(a.archivedAt) }))) : null;
  const account = detection?.kind === "found" ? detection.account : undefined;
  const identityProblem = staged && !named ? CSV_WITHOUT_ACCOUNT : detection && detection.kind !== "found" ? detection.message : "";
  // The server time zone is asked once per account. The zone the owner confirmed for the account's connector comes first (it is the zone the
  // synchronized trades use); otherwise the zone of the account's last import is used again until changed.
  const confirmedZone = account?.connection?.brokerTimezone || undefined;
  const lastZone = account ? history?.find((h) => h.accountId === account.id && h.sourceTimezone)?.sourceTimezone : undefined;
  const timeZone = zoneChoice || confirmedZone || lastZone || "";
  const zoneMismatch = Boolean(confirmedZone && timeZone && timeZone !== confirmedZone);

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
    const format = formatOfName(source.name);
    if (format !== "csv") {
      const problem = !format
        ? "Choose an MT5 report (.html, .htm, .xlsx, .xml) or a .csv file."
        : source.size > MAX_REPORT_BYTES
          ? `Choose a report file up to ${MAX_REPORT_MB} MB.`
          : null;
      const data = problem ? null : new Uint8Array(await source.arrayBuffer());
      const parsed = data && format ? await parseReport(data, format) : { error: problem ?? "" };
      setBusy("");
      if ("error" in parsed) {
        setError(`${source.name}: ${parsed.error}`);
        setStaged(null);
        return;
      }
      setError("");
      setStaged({ kind: "report", name: source.name, format: format!, data: data!, report: parsed.report });
      return;
    }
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
      kind: "csv",
      name: source.name,
      text: read.text,
      headerLine,
      mapping: suggestDealMapping("error" in found ? [] : found.headers),
      decimal: suggestDecimal("error" in found ? "," : found.delimiter),
    });
  }

  const request = () =>
    report
      ? { file: report.data, meta: { fileName: report.name, format: report.format, options: { timeZone } } }
      : csv && {
          file: csv.text,
          meta: {
            fileName: csv.name,
            format: "csv",
            mapping: csv.mapping,
            options: { headerLine: csv.headerLine, timeZone, dateOrder, decimal: csv.decimal },
          },
        };

  async function check() {
    const body = request();
    if (!body) return;
    setBusy("checking");
    setError("");
    reset();
    const answer = await sendImport<ImportPreview>("preview", body.meta, body.file);
    setBusy("");
    if (answer.ok) setPreview(answer.data);
    else setError(answer.error);
  }

  async function confirm() {
    const body = request();
    if (!body || !preview) return;
    setBusy("importing");
    setError("");
    const answer = await sendImport<ImportSaved>("confirm", { ...body.meta, digest: preview.digest, decisions }, body.file);
    setBusy("");
    if (!answer.ok) {
      setError(answer.error);
      if (answer.code === "changed") reset();
      return;
    }
    putSavedTrades(answer.data.trades);
    putSaved(answer.data.saved);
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
  // The minimal preview (P2I-R2): closed trades in the file, whether new or already recorded, their period and net result.
  const closed = positions.filter((p) => p.trade && ["new", "duplicate", "ambiguous"].includes(p.status));
  const days = closed.map((p) => p.trade!.tradingDay).sort();
  const netCents = closed.reduce((total, p) => total + (signedCents(p.trade!.recordedNet) ?? 0), 0);
  const currency = preview?.account.currency ?? account?.currency ?? "USD";
  const money = (text: string | null | undefined) => (text ? formatMoney(Number(text), currency, true) : "N/A");

  const positionColumns: Column<Position>[] = [
    { header: "Status", cell: (p) => <Badge {...STATUS[p.status]} /> },
    { header: "Position", tone: () => "ticket-id", cell: (p) => p.position },
    { header: "Symbol", cell: (p) => p.symbol },
    { header: "Side", cell: (p) => (p.trade ? <SideBadge side={p.trade.direction} /> : "—") },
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
    { header: report ? "Report row" : "Line", cell: (l) => l.line },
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

  const canCheck = Boolean(account && timeZone && !busy && (report || (csv && headers.length && !mappingProblem)));
  const zoneField = (
    <Field label="Broker server time zone" htmlFor="map-zone" help={report ? "MT5 reports show the broker's server time; the report does not name its zone." : undefined}>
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
  );
  const discard = (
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
  );
  // An unidentified file cannot be previewed: the reason and its fix are shown instead.
  const previewButton = identityProblem ? null : (
    <div className="report-actions full">
      <Button variant="primary" busy={busy === "checking"} disabled={!canCheck} onClick={check}>
        {busy === "checking" ? "Checking…" : "Preview import"}
      </Button>
    </div>
  );

  return (
    <>
      <PageHeader title="Imports" description="MT5 trade history, matched to its account and reviewed before anything is saved." />
      <Card className="panel page-panel">
        <PanelHead title="Choose file" />
        <div className="cert-form-grid">
          <Field
            label="MT5 report or CSV file"
            htmlFor="importFile"
            help={`In MT5: History tab, right-click, Report, save as HTML or Open XML (.xlsx). Up to ${MAX_REPORT_MB} MB · CSV up to ${MAX_MT5_MB} MB · up to ${MAX_MT5_ROWS.toLocaleString("en-US")} deals.`}
          >
            <Input id="importFile" type="file" accept={FILE_TYPES} disabled={Boolean(busy)} onChange={(e) => choose(e.currentTarget)} />
          </Field>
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
          <PanelHead title={report ? "MT5 report" : "CSV file"} description={report ? `${report.name} · ${FORMAT_LABEL[report.format]}` : csv?.name}>
            {discard}
          </PanelHead>
          <div className="portfolio-report-options">
            {named && <DetailPair label="File account" value={[named.login, named.server, named.currency, named.environment].filter(Boolean).join(" · ")} />}
            {account && <DetailPair label="Detected account" value={`${account.label} · login ${account.login} · ${account.server}`} />}
            {identityProblem && (
              <div className="full import-result" role="alert">
                <span>{identityProblem}</span>
                {detection?.kind === "none" && (
                  <ButtonLink size="small" href="/accounts">
                    Create account
                  </ButtonLink>
                )}
              </div>
            )}
            {account && zoneField}
            {zoneMismatch && (
              <div className="full import-result" role="status">
                <span>
                  This account&apos;s MT5 connector uses {confirmedZone === NY_CLOSE_ZONE ? "New York close (UTC+2 winter, UTC+3 US summer)" : confirmedZone}.
                  MT5 files show the same broker server time, so another zone shifts every imported time and can move trades to another day.
                </span>
              </div>
            )}
            {report && previewButton}
          </div>
        </Card>
      )}
      {csv && account && (
        <Card className="panel page-panel">
          <PanelHead title="Map columns" description={headers.length ? plural(table && !("error" in table) ? table.rows.length : 0, "row") : undefined} />
          <div className="portfolio-report-options">
            <Field label="Column names on line" htmlFor="map-header">
              <Input
                id="map-header"
                type="number"
                min={1}
                value={csv.headerLine}
                onChange={(e) => {
                  const headerLine = Number(e.currentTarget.value) || 1;
                  const found = readTable(csv.text, headerLine);
                  reset();
                  setStaged({ ...csv, headerLine, mapping: suggestDealMapping("error" in found ? [] : found.headers) });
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
                value={csv.decimal}
                options={[
                  { value: ".", label: "Point (1234.56)" },
                  { value: ",", label: "Comma (1234,56)" },
                ]}
                onValueChange={(v) => {
                  reset();
                  setStaged({ ...csv, decimal: v === "," ? "," : "." });
                }}
              />
            </Field>
            {DEAL_FIELDS.map((f) => (
              <Field key={f.key} label={f.required ? f.label : `${f.label} (optional)`} htmlFor={`map-${f.key}`}>
                <NativeSelect
                  id={`map-${f.key}`}
                  value={csv.mapping[f.key] ?? ""}
                  options={[
                    { value: "", label: f.required ? "Select a column" : "Not in this file" },
                    ...headers.map((h, i) => ({ value: String(i), label: `${i + 1}. ${h || "(no name)"}` })),
                  ]}
                  onValueChange={(v) => {
                    reset();
                    setStaged({ ...csv, mapping: { ...csv.mapping, [f.key]: v === "" ? null : Number(v) } });
                  }}
                />
              </Field>
            ))}
            {table && "error" in table && <span className="profile-status full">{table.error}</span>}
            {mappingProblem && <span className="report-status full">{mappingProblem}</span>}
            {table && !("error" in table) && table.stoppedAt && (
              <span className="report-status full">{`The table ends before line ${table.stoppedAt}, which starts another section.`}</span>
            )}
            {previewButton}
          </div>
        </Card>
      )}
      {preview && staged && (
        <Card className="panel page-panel">
          <PanelHead
            title="Preview and review"
            description="Nothing is saved until you confirm. Recorded trades are never changed."
          />
          <div className="portfolio-report-options">
            <DetailPair label="Detected account" value={`${preview.account.label} · login ${preview.account.login}`} />
            <DetailPair label="Trading period" value={days.length ? `${days[0]} – ${days.at(-1)}` : "No closed trades"} />
            <DetailPair label="Closed trades" value={String(closed.length)} />
            <DetailPair label="Net P&L" value={closed.length ? formatMoney(netCents / 100, currency, true) : "N/A"} />
            <DetailPair label="New / duplicate" value={`${count("new")} new · ${count("duplicate")} duplicate${ambiguous.length ? ` · ${ambiguous.length} to decide` : ""}`} />
          </div>
          <details className="import-details" open={ambiguous.length > 0}>
            <summary>Review rows</summary>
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
          </details>
          <div className="import-confirm">
            {undecided > 0 && <p className="muted">{`Choose a decision for ${`${undecided} possible match${undecided === 1 ? "" : "es"}`}.`}</p>}
            <label className="switch">
              <Checkbox checked={confirmed} disabled={undecided > 0 || busy === "importing"} onChange={(e) => setConfirmed(e.target.checked)} />
              {`I reviewed this preview and want to add ${plural(toImport, "trade")} to ${preview.account.label} (login ${preview.account.login})`}
            </label>
            <div className="report-actions">
              <Button variant="primary" busy={busy === "importing"} disabled={!confirmed || undecided > 0 || Boolean(busy)} onClick={confirm}>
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
