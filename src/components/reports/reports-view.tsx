"use client";

import { Glyph } from "@/components/ui/glyph";
import { Checkbox, Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useRef, useState } from "react";
import { accountLabel } from "@/components/common/filters";
import { Notice, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { downloadText, toCsv } from "@/lib/files";
import { scopeLabel } from "@/lib/finance/scope";
import { printReport, reportDocument } from "@/lib/report-document";
import { reportCsv, reportData, type ReportData } from "@/lib/reports";
import { updateReport, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { ReportBody } from "./report-body";

const INVALID_RANGE = "Choose a valid date range.";
const SCOPES = [
  { value: "all", label: "All accounts" },
  { value: "prop", label: "Prop firm accounts" },
  { value: "live", label: "Live trading accounts" },
];
const SWITCHES = [
  ["maskLogins", "Mask account login numbers (recommended)"],
  ["includeTrades", "Include individual closed trades"],
  ["includeCertificates", "Include uploaded certificate evidence (review files for private identifiers)"],
] as const;

export function ReportsView() {
  const { report: settings } = useUi();
  const workspace = useWorkspace();
  const [status, setStatus] = useState("The report below is the exact content included in the HTML/print export.");
  const preview = useRef<HTMLDivElement>(null);
  const report = reportData(workspace, settings);

  /** Runs an export once the range is valid and the owner accepts any private content. */
  const exportReport = (run: (data: ReportData, body: string) => string) => {
    if (!report) return setStatus(INVALID_RANGE);
    const sensitive = !settings.maskLogins || settings.includeCertificates;
    const accepted =
      !sensitive ||
      window.confirm(
        "This report may include account identifiers or private certificate contents. Review the preview carefully. Continue with export?",
      );
    if (accepted) setStatus(run(report, preview.current?.innerHTML ?? ""));
  };
  const exportHtml = () =>
    exportReport((_, body) => {
      downloadText(reportDocument(body), "text/html", `TradeAxis_Portfolio_DEMO_${settings.from}_${settings.to}.html`);
      return "HTML report export generated.";
    });
  const print = () =>
    exportReport((_, body) =>
      printReport(body)
        ? "Print view opened. Choose “Save as PDF” as the destination."
        : "Print window blocked. Download the HTML report and print it from your browser.",
    );
  const exportCsv = () =>
    exportReport((data) => {
      const all = data.strategyName === null;
      const fileName = all ? "TradeAxis_Portfolio_DEMO.csv" : "TradeAxis_Strategy_DEMO.csv";
      downloadText(toCsv(reportCsv(data, settings)), "text/csv;charset=utf-8", fileName);
      return all
        ? "Account performance CSV generated; certificate files are not embedded in CSV."
        : "Strategy-specific portfolio CSV generated.";
    });

  return (
    <>
      <PageHeader title="Reports" description="Generate a portfolio performance report for review and sharing." />
      <Notice>
        <b>Portfolio export</b> Choose accounts, reporting period, privacy and supporting evidence before sharing. No login credentials or
        profile contact email are included.
      </Notice>
      <Card className="panel">
        <PanelHead title="Report configuration" description="Export printable HTML, PDF via your browser, or account performance CSV." />
        <div className="portfolio-report-options">
          <Field label="Accounts" htmlFor="reportScope">
            <NativeSelect
              id="reportScope"
              value={settings.scope}
              options={[...SCOPES, ...workspace.accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))]}
              onValueChange={(scope) => updateReport({ scope })}
            />
          </Field>
          <Field label="From" htmlFor="reportFrom">
            <Input id="reportFrom" type="date" value={settings.from} onChange={(e) => updateReport({ from: e.target.value })} />
          </Field>
          <Field label="To" htmlFor="reportTo">
            <Input id="reportTo" type="date" value={settings.to} onChange={(e) => updateReport({ to: e.target.value })} />
          </Field>
          <Field label="Strategy filter" htmlFor="reportStrategy">
            <NativeSelect
              id="reportStrategy"
              value={settings.strategyId}
              options={[{ value: "all", label: "All strategies" }, ...workspace.strategies.map((s) => ({ value: s.id, label: s.name }))]}
              onValueChange={(strategyId) => updateReport({ strategyId })}
            />
          </Field>
          <div className="profile-field full">
            {SWITCHES.map(([key, label]) => (
              <label key={key} className="switch">
                <Checkbox checked={settings[key]} onChange={(e) => updateReport({ [key]: e.target.checked })} /> {label}
              </label>
            ))}
            <div className="report-actions">
              <Button variant="primary" onClick={exportHtml}>
                <Glyph char="↓" /> Export HTML
              </Button>
              <Button onClick={print}>Print / Save PDF</Button>
              <Button onClick={exportCsv}><Glyph char="↓" /> Export CSV</Button>
            </div>
            <span className="report-status" role="status">
              {status}
            </span>
          </div>
        </div>
      </Card>
      <Card className="panel report-preview page-panel" ref={preview}>
        {report ? (
          <ReportBody
            report={report}
            settings={settings}
            trader={workspace.profile.name || "Trader"}
            scopeName={scopeLabel(workspace.accounts, settings.scope)}
            accounts={workspace.accounts}
          />
        ) : (
          <div className="report-caution">{INVALID_RANGE}</div>
        )}
      </Card>
      <PageFooter>TradeAxis · Export design preview; synthetic performance only.</PageFooter>
    </>
  );
}
