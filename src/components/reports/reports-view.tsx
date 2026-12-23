"use client";

import { Glyph } from "@/components/ui/glyph";
import { Checkbox } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useRef, useState } from "react";
import { Notice, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { downloadText, toCsv } from "@/lib/files";
import { scopeLabel } from "@/lib/finance/scope";
import { plural } from "@/lib/format";
import { printReport, reportDocument } from "@/lib/report-document";
import { buildReport, detailCsv, isTradingReport, REPORT_TYPES, summaryCsv } from "@/lib/report-builder";
import { reportCsv, reportData } from "@/lib/reports";
import { updateReport, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { BuiltReportBody } from "./built-report-body";
import { ReportBody } from "./report-body";
import { filterText, ReportFilters } from "./report-filters";
import { PERSONAL } from "@/lib/mode";

const INVALID_RANGE = "Choose a valid date range.";
/** Demo exports say so in their file names; a personal workspace's exports hold saved records. */
const TAG = PERSONAL ? "" : "_DEMO";
const SWITCHES = [
  ["maskLogins", "Mask account login numbers (recommended)"],
  ["includeTrades", "Include individual closed trades"],
  ["includeCertificates", "Include uploaded certificate evidence (review files for private identifiers)"],
] as const;

export function ReportsView() {
  const { report: settings } = useUi("report");
  const workspace = useWorkspace();
  const [status, setStatus] = useState("The report below is the exact content included in the HTML/print export.");
  const preview = useRef<HTMLDivElement>(null);
  const { type } = settings;
  const portfolio = type === "portfolio" ? reportData(workspace, settings) : null;
  const report = buildReport(workspace, settings);
  const name = type === "portfolio" ? "Portfolio" : REPORT_TYPES[type].replaceAll(" ", "_");
  const switches = SWITCHES.filter(([key]) => (key === "maskLogins" ? isTradingReport(type) : key !== "includeCertificates" || type === "portfolio"));

  /** Runs an export once the range is valid and the owner accepts any private content. */
  const exportReport = (run: (body: string) => string) => {
    if (!report) return setStatus(INVALID_RANGE);
    const sensitive = switches.some(([key]) => (key === "maskLogins" ? !settings.maskLogins : key === "includeCertificates" && settings.includeCertificates));
    const accepted =
      !sensitive ||
      window.confirm(
        "This report may include account identifiers or private certificate contents. Review the preview carefully. Continue with export?",
      );
    if (accepted) setStatus(run(preview.current?.innerHTML ?? ""));
  };
  const saveCsv = (rows: Parameters<typeof toCsv>[0], fileName: string) => downloadText(toCsv(rows), "text/csv;charset=utf-8", fileName);
  const title = type === "portfolio" ? "Trading Portfolio" : REPORT_TYPES[type];
  const exportHtml = () =>
    exportReport((body) => {
      downloadText(reportDocument(body, title), "text/html", `TradeAxis_${name}${TAG}_${settings.from}_${settings.to}.html`);
      return "HTML report export generated.";
    });
  const print = () =>
    exportReport((body) =>
      printReport(body, title)
        ? "Print view opened. Choose “Save as PDF” as the destination."
        : "Print window blocked. Download the HTML report and print it from your browser.",
    );
  const exportCsv = () =>
    exportReport(() => {
      if (!portfolio) {
        if (report) saveCsv(summaryCsv(report, settings), `TradeAxis_${name}${TAG}_summary.csv`);
        return "Summary CSV generated: every figure and table of this report.";
      }
      const all = portfolio.strategyName === null;
      saveCsv(reportCsv(portfolio, settings), all ? `TradeAxis_Portfolio${TAG}.csv` : `TradeAxis_Strategy${TAG}.csv`);
      return all
        ? "Account performance CSV generated; certificate files are not embedded in CSV."
        : "Strategy-specific portfolio CSV generated.";
    });
  const exportDetail = () =>
    exportReport(() => {
      if (report) saveCsv(detailCsv(report), `TradeAxis_${name}${TAG}_detail.csv`);
      return `Detail CSV generated: ${plural(report?.detail.rows.length ?? 0, "record")}.`;
    });
  const head = {
    trader: workspace.profile.name || "Trader",
    scopeName: scopeLabel(workspace.accounts, settings.scope),
    filters: filterText(settings, workspace.strategies),
  };

  return (
    <>
      <PageHeader title="Reports" description="Trading, strategy and financial reports for review and sharing." />
      <Notice>
        <b>Report export</b> Choose the report type, accounts, reporting period, privacy and supporting evidence before sharing. No login credentials or
        profile contact email are included.
      </Notice>
      <Card className="panel">
        <PanelHead title="Report configuration" description="Export printable HTML, PDF via your browser, or CSV." />
        <div className="portfolio-report-options">
          <ReportFilters settings={settings} data={workspace} />
          <div className="profile-field full">
            {switches.map(([key, label]) => (
              <label key={key} className="switch">
                <Checkbox checked={settings[key]} onChange={(e) => updateReport({ [key]: e.target.checked })} /> {key === "includeTrades" && !isTradingReport(type) ? "Include individual financial records" : label}
              </label>
            ))}
            <div className="report-actions">
              <Button variant="primary" onClick={exportHtml}>
                <Glyph char="↓" /> Export HTML
              </Button>
              <Button onClick={print}>Print / Save PDF</Button>
              <Button onClick={exportCsv}><Glyph char="↓" /> Export CSV</Button>
              <Button onClick={exportDetail}><Glyph char="↓" /> Export detail CSV</Button>
            </div>
            <span className="report-status" role="status">
              {status}
            </span>
          </div>
        </div>
      </Card>
      <Card className="panel report-preview page-panel" ref={preview}>
        {portfolio ? (
          <ReportBody report={portfolio} settings={settings} accounts={workspace.accounts} {...head} />
        ) : report ? (
          <BuiltReportBody report={report} includeRecords={settings.includeTrades} from={settings.from} to={settings.to} {...head} />
        ) : (
          <div className="report-caution">{INVALID_RANGE}</div>
        )}
      </Card>
      <PageFooter>TradeAxis · Export design preview; synthetic performance only.</PageFooter>
    </>
  );
}
