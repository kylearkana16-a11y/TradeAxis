import { DataTable, type Column } from "@/components/common/data-table";
import { Metric, MetricGrid } from "@/components/common/metrics";
import { formatGain, formatMoney, formatPercent, formatR, formatRatio, toneOf } from "@/lib/format";
import { compactDetail, type BuiltReport, type ReportTable } from "@/lib/report-builder";
import { ReportHead, type ReportHeadProps } from "./report-head";

type Format = ReportTable["columns"][number][1];
type Cell = ReportTable["rows"][number][number];
interface Row {
  id: string;
  cells: Cell[];
  total: boolean;
}

function formatCell(value: Cell, format: Format, currency: string): string {
  if (typeof value === "string") return value;
  if (value === null) return "N/A";
  switch (format) {
    case "money":
      return formatMoney(value, currency);
    case "signed":
      return formatMoney(value, currency, true);
    case "percent":
      return formatPercent(value);
    case "gain":
      return formatGain(value);
    case "ratio":
      return formatRatio(value);
    case "r":
      return formatR(value);
    default:
      return String(value);
  }
}

const toned = (format: Format) => ["signed", "gain", "r"].includes(format);
const toneFor = (value: Cell, format: Format) => (toned(format) && typeof value === "number" ? toneOf(value) : "");

function TableSection({ table, currency }: { table: ReportTable; currency: string }) {
  const columns = table.columns.map(
    ([header, format], i): Column<Row> => ({
      header,
      numeric: format !== "text",
      tone: ({ cells }) => toneFor(cells[i], format),
      cell: ({ cells, total }) => {
        const text = formatCell(cells[i], format, currency);
        return total ? <strong>{text}</strong> : text;
      },
    }),
  );
  const rows: Row[] = table.rows.map((cells, i) => ({ id: String(i), cells, total: false }));
  if (table.total && rows.length) rows.push({ id: "total", cells: table.total, total: true });
  return (
    <div className="report-section">
      <h3>{table.title}</h3>
      <DataTable columns={columns} rows={rows} rowKey={(r) => r.id} empty={table.empty ?? "No records in selected period."} />
    </div>
  );
}

interface BuiltReportBodyProps extends Omit<ReportHeadProps, "title" | "currency"> {
  report: BuiltReport;
  includeRecords: boolean;
}

/** Every report except the portfolio one. Like it, the markup is also the HTML and PDF export and holds no controls. */
export function BuiltReportBody({ report, includeRecords, ...head }: BuiltReportBodyProps) {
  const { currency } = report;
  return (
    <>
      <ReportHead {...head} title={report.title} currency={currency} />
      <MetricGrid>
        {report.figures.map(({ label, value, format, context }) => (
          <Metric key={label} label={label} value={formatCell(value, format, currency)} tone={toneFor(value, format)} context={context} />
        ))}
      </MetricGrid>
      {[...report.tables, ...(includeRecords ? [compactDetail(report.detail)] : [])].map((table) => (
        <TableSection key={table.title} table={table} currency={currency} />
      ))}
      <div className="report-section">
        <h3>Report methodology and limitations</h3>
        {report.notes.map((note) => (
          <p key={note} className="report-meta">
            {note}
          </p>
        ))}
      </div>
    </>
  );
}
