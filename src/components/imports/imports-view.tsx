"use client";

import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useMemo, useState } from "react";
import { accountOptions } from "@/components/common/filters";
import { DetailPair, Notice, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { plural } from "@/lib/format";
import {
  IMPORT_FIELDS,
  mappingError,
  MAX_IMPORT_MB,
  MAX_IMPORT_ROWS,
  readCsvFile,
  reviewImport,
  suggestMapping,
  type ColumnMapping,
  type CsvFile,
  type TradeDraft,
} from "@/lib/imports";
import { isActive } from "@/lib/domain/types";
import { importTrades, useWorkspace } from "@/state/workspace-store";
import { PERSONAL } from "@/lib/mode";
import { ImportReview } from "./import-review";
import { Mt5ImportView } from "./mt5-import-view";

interface Staged {
  name: string;
  file: CsvFile;
  mapping: ColumnMapping;
}

/** Personal mode imports MT5 deals into the private workspace (P2I); the demo keeps its browser-only preview of synthetic files. */
export function ImportsView() {
  return PERSONAL ? <Mt5ImportView /> : <DemoImportsView />;
}

function DemoImportsView() {
  const { accounts, trades, unsaved } = useWorkspace();
  const [accountId, setAccountId] = useState("");
  const [staged, setStaged] = useState<Staged | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  const account = accounts.find((a) => a.id === accountId);
  const problem = staged && mappingError(staged.mapping);
  const rows = useMemo(
    () => (staged && account && !problem ? reviewImport(staged.file, staged.mapping, account, trades) : null),
    [staged, account, problem, trades],
  );

  async function choose(input: HTMLInputElement) {
    const source = input.files?.[0];
    if (!source) return;
    const file = await readCsvFile(source);
    // Cleared so the same file can be chosen again after it is corrected.
    input.value = "";
    setResult("");
    const failed = "error" in file;
    setError(failed ? `${source.name}: ${file.error}` : "");
    setStaged(failed ? null : { name: source.name, file, mapping: suggestMapping(file.headers) });
  }

  function confirm(drafts: TradeDraft[]) {
    const { added, skipped, stored } = importTrades(drafts);
    setStaged(null);
    setResult(
      [
        `${plural(added, "trade")} imported into ${account?.label}.`,
        skipped ? `${plural(skipped, "duplicate")} skipped.` : "",
        stored ? "Saved in this browser only." : "Browser storage unavailable or full; these trades last for this session only.",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }

  return (
    <>
      <PageHeader title="Imports" description="Staged CSV imports with review before acceptance." />
      <Card className="panel info-card">
        <h2>MT5 statement import</h2>
        <p>The application will validate columns, preserve source precision, flag duplicates, then request approval.</p>
        <DetailPair label="1. Upload" value="CSV statement" />
        <DetailPair label="2. Preview" value="Validate and map columns" />
        <DetailPair label="3. Review" value="Flag potential duplicates" />
        <DetailPair label="4. Commit" value="Requires owner confirmation" />
        <Notice className="import-notice">
          Design preview: import synthetic data only. The file is read in this browser and never uploaded. Amounts are read as USD and dates
          as written.
        </Notice>
      </Card>
      <Card className="panel page-panel">
        <PanelHead title="Choose statement" />
        <div className="cert-form-grid">
          <Field label="Destination account" htmlFor="importAccount">
            <NativeSelect
              id="importAccount"
              value={accountId}
              options={[{ value: "", label: "Select an account" }, ...accountOptions(accounts.filter(isActive))]}
              onValueChange={setAccountId}
            />
          </Field>
          <Field
            label="CSV file"
            htmlFor="importFile"
            help={`.csv with a header row · up to ${MAX_IMPORT_MB} MB and ${MAX_IMPORT_ROWS.toLocaleString("en-US")} rows.`}
          >
            <Input id="importFile" type="file" accept=".csv,text/csv" onChange={(e) => choose(e.currentTarget)} />
          </Field>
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
          <PanelHead title="Map columns" description={`${staged.name} · ${plural(staged.file.rows.length, "row")}`}>
            <Button size="small" onClick={() => setStaged(null)}>
              Discard file
            </Button>
          </PanelHead>
          <div className="portfolio-report-options">
            {IMPORT_FIELDS.map((f) => (
              <Field key={f.key} label={f.required ? f.label : `${f.label} (optional)`} htmlFor={`map-${f.key}`}>
                <NativeSelect
                  id={`map-${f.key}`}
                  value={staged.mapping[f.key] ?? ""}
                  options={[
                    { value: "", label: f.required ? "Select a column" : "Not in this file" },
                    ...staged.file.headers.map((h, i) => ({ value: String(i), label: h || `Column ${i + 1}` })),
                  ]}
                  onValueChange={(v) => setStaged({ ...staged, mapping: { ...staged.mapping, [f.key]: v === "" ? null : Number(v) } })}
                />
              </Field>
            ))}
            <span className="report-status full">
              MT5 “Profit” usually excludes commission and swap. Map a column that already includes them as Net P&L.
            </span>
          </div>
        </Card>
      )}
      {staged && !rows && (
        <Card className="panel cert-empty page-panel" role="status">
          {problem ?? "Select a destination account to preview the trades."}
        </Card>
      )}
      {staged && rows && account && (
        // A changed file, mapping or account starts a new review, so an earlier confirmation never carries over.
        <ImportReview key={JSON.stringify([staged.name, staged.mapping, account.id])} rows={rows} account={account} onConfirm={confirm} />
      )}
      <PageFooter>
        {unsaved.includes("trades")
          ? "Browser storage unavailable or full; recently imported trades are session-only."
          : "Imported trades are stored in this browser only and are lost when browser data is cleared."}
      </PageFooter>
    </>
  );
}
