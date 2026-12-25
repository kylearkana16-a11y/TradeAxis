import { SideBadge } from "@/components/common/side-badge";
import { DataTable, type Column } from "@/components/common/data-table";
import { reportingCurrency } from "@/lib/finance/reporting";
import { TradingMetrics } from "@/components/common/metrics";
import { DataImage } from "@/components/common/primitives";
import { isImageCertificate } from "@/lib/certificates";
import type { Account, Certificate, Trade } from "@/lib/domain/types";
import type { GroupStats } from "@/lib/finance/analytics";
import { formatPercent, formatUsd, plural, toneOf } from "@/lib/format";
import type { ReportData, ReportSettings } from "@/lib/reports";
import { ReportHead } from "./report-head";
import { PERSONAL } from "@/lib/mode";

interface ReportBodyProps {
  report: ReportData;
  settings: ReportSettings;
  trader: string;
  scopeName: string;
  filters: string | null;
  accounts: readonly Account[];
}

type AccountRow = ReportData["accounts"][number];

const accountColumns = (): Column<AccountRow>[] => [
  {
    header: "Account",
    cell: ({ account }) => (
      <>
        <strong>{account.label}</strong>
        <br />
        <span className="subcell">{account.name}</span>
      </>
    ),
  },
  { header: "Type / Status", cell: ({ account }) => `${account.type} · ${account.status}` },
  { header: "Account login", cell: (r) => r.login },
  { header: "Closed trades", cell: (r) => r.stats.count },
  { header: "Win rate", cell: (r) => formatPercent(r.stats.winRate) },
  { header: "Profit retention", cell: (r) => formatPercent(r.stats.profitRetention) },
  {
    header: `Net P&L (${reportingCurrency()})`,
    numeric: true,
    tone: (r) => toneOf(r.stats.net),
    cell: (r) => (r.stats.count ? formatUsd(r.stats.net, true) : "—"),
  },
];

/** Net result with V13's proportional bar. Styles are inline so the exported file keeps them. */
function MonthBar({ net, max }: { net: number; max: number }) {
  const color = net >= 0 ? "#16734a" : "#b33a3a";
  return (
    <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
      <div style={{ width: 100, height: 8, background: "var(--subtle)", borderRadius: 4 }}>
        <div style={{ width: `${Math.round((Math.abs(net) / max) * 100)}%`, height: 8, borderRadius: 4, background: color }} />
      </div>
      <strong className={toneOf(net)}>{formatUsd(net, true)}</strong>
    </div>
  );
}

/** The report itself. Its markup is also the HTML and PDF export, so it must not hold controls. */
export function ReportBody({ report, settings, trader, scopeName, filters, accounts }: ReportBodyProps) {
  const accountOf = (id: string) => accounts.find((a) => a.id === id);
  const max = Math.max(1, ...report.months.map((m) => Math.abs(m.stats.net)));
  const monthColumns: Column<GroupStats>[] = [
    { header: "Month", cell: (m) => m.name },
    { header: `Realized net P&L (${reportingCurrency()})`, cell: (m) => <MonthBar net={m.stats.net} max={max} /> },
    { header: "Closed trades", cell: (m) => m.stats.count },
    { header: "Win rate", cell: (m) => formatPercent(m.stats.winRate) },
  ];
  const tradeColumns: Column<Trade>[] = [
    { header: "Date", cell: (t) => t.date },
    { header: "Symbol", cell: (t) => t.symbol },
    { header: "Side", cell: (t) => <SideBadge side={t.direction} /> },
    { header: "Account", cell: (t) => accountOf(t.account)?.label },
    { header: "Net P&L USD", numeric: true, cell: (t) => formatUsd(t.net, true) },
  ];
  const imported = report.importedCount
    ? `, plus ${plural(report.importedCount, "trade")} imported from a local CSV file and not verified`
    : "";

  return (
    <>
      <ReportHead title="Trading Portfolio Report" trader={trader} scopeName={scopeName} from={settings.from} to={settings.to} currency={reportingCurrency()} filters={filters} />
      <TradingMetrics stats={report.stats} />
      <div className="report-section">
        <h3>Performance by account</h3>
        <DataTable columns={accountColumns()} rows={report.accounts} rowKey={(r) => r.account.id} empty="No accounts for this selection." />
      </div>
      <div className="report-section">
        <h3>Monthly performance</h3>
        <DataTable columns={monthColumns} rows={report.months} rowKey={(m) => m.id} empty="No records in selected period." />
      </div>
      {settings.includeTrades && (
        <div className="report-section">
          <h3>Closed trade records</h3>
          <DataTable columns={tradeColumns} rows={report.trades} rowKey={(t) => t.id} empty="No records in selected period." />
        </div>
      )}
      {settings.includeCertificates && (
        <div className="report-section">
          <h3>Supporting certificates / evidence</h3>
          <p className="report-meta">
            Owner-provided files, not independently verified. Image/PDF contents may expose personal or account identifiers even when login
            masking is enabled.
          </p>
          <div className="report-cert-list">
            {report.certificates.map((c) => (
              <CertificateItem key={c.id} certificate={c} firm={accountOf(c.account)?.name ?? "Unknown firm"} />
            ))}
            {!report.certificates.length && <p>No certificates uploaded for selected accounts.</p>}
          </div>
        </div>
      )}
      <div className="report-section">
        <h3>Report methodology and limitations</h3>
        <p className="report-meta">
          {`Realized net trading results are separate from firm expenses, payouts and personal transfers. ${PERSONAL ? `All amounts are in ${reportingCurrency()}; trades of an account in another currency are converted with the rate of their closing day, and trades without one are left out and listed on the page notice. Realized R uses the original amounts.` : "All accounts are sample USD records."} Nominal funded allocation is not personal capital. Data source: ${PERSONAL ? "saved workspace records, not verified by a broker" : `synthetic prototype${imported}`}. Open positions, complete broker history and verified returns are unavailable.`}
        </p>
      </div>
    </>
  );
}

function CertificateItem({ certificate: c, firm }: { certificate: Certificate; firm: string }) {
  return (
    <div className="report-cert-item">
      <strong>{c.title}</strong>
      <p>{`${c.type} · ${firm} · ${c.date}`}</p>
      {c.fileId ? (
        // P2H: a private file is never embedded in an export, and no temporary link to it is written into one.
        <p>{`${c.filename} · stored privately in TradeAxis; not embedded in this report.`}</p>
      ) : isImageCertificate(c) ? (
        <DataImage src={c.data} alt={c.title} />
      ) : (
        <>
          <p>{`PDF: ${c.filename} · PDF is included as a downloadable original in the HTML report; print separately.`}</p>
          <a href={c.data} download={c.filename}>
            Download original PDF
          </a>
        </>
      )}
    </div>
  );
}
