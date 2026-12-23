import { manilaTime } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";

/** V13's light, self-contained stylesheet for the exported report. It does not follow the app theme. */
const STYLES = `
body{font:14px Arial,sans-serif;color:#17232e;margin:0 auto;padding:32px;max-width:1050px;--subtle:#e9eef2;--canvas:#f4f6f8;--muted:#526170;--line:#d8e0e6}
h2,h3{margin:8px 0}
.report-brand{font-size:24px;font-weight:bold;color:#2563a6;letter-spacing:2px}
.report-meta,.subcell,.metric-sub{font-size:12px;color:#526170}
.report-caution{background:#fff5e1;border:1px solid #8a5a12;padding:12px;font-weight:bold;color:#8a5a12;margin:12px 0}
.metric-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.metric{border:1px solid #d8e0e6;padding:12px;border-radius:6px}
.metric-val{font-size:22px;font-weight:bold;margin:7px 0}
.metric-label{font-size:12px}
.positive{color:#16734a}
.negative{color:#b33a3a}
.report-section{margin-top:20px}
table{border-collapse:collapse;width:100%;font-size:12px}
td,th{text-align:left;padding:9px;border-bottom:1px solid #d8e0e6}
th{background:#f4f6f8}
.num{text-align:right}
.report-cert-list{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.report-cert-item{border:1px solid #d8e0e6;padding:12px;break-inside:avoid}
.report-cert-item img{width:100%;max-height:330px;object-fit:contain}
.badge{font-weight:bold;color:#8a5a12}
a{color:#2563a6}
.report-head{display:flex;justify-content:space-between;gap:12px}
@media(max-width:650px){body{padding:14px}
.metric-grid{grid-template-columns:1fr 1fr}
.scroll-table{overflow:auto}
.report-cert-list{grid-template-columns:1fr}}
@page{margin:12mm}
@media print{body{padding:0;max-width:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.metric-grid{grid-template-columns:repeat(4,1fr)}
.metric,.report-caution{break-inside:avoid}
.metric-val{font-size:17px}
table{font-size:10px}
td,th{padding:6px 5px}
thead{display:table-header-group}
tr{break-inside:avoid}
.report-section{break-inside:auto}
h3{break-after:avoid}
a{color:#17232e}}
`;

/** Wraps the on-screen report markup, so the HTML export and the PDF always match the preview. Only the demo's title says DEMO. */
export const reportDocument = (body: string, title = "Trading Portfolio") =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AXIS ${title}${PERSONAL ? "" : " — DEMO"}</title><style>${STYLES}</style></head><body>${body}<p class="report-meta">Generated ${manilaTime(new Date().toISOString())} · Asia/Manila</p></body></html>`;

/** Opens the report in its own window with the browser's print dialog. Returns false when the window is blocked. */
export function printReport(body: string, title?: string): boolean {
  const target = window.open("", "_blank");
  if (!target) return false;
  target.document.open();
  target.document.write(reportDocument(body, title));
  target.document.close();
  target.focus();
  // Certificate images must be decoded first, or they print blank.
  const images = Array.from(target.document.images, (image) => image.decode().catch(() => undefined));
  void Promise.all(images).then(() => target.print());
  return true;
}
