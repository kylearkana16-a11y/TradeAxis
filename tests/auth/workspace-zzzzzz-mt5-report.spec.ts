import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";
import { reportCsv, reportHtml, reportSpreadsheetMl, reportXlsx, standardReport } from "../unit/mt5-report-fixture";

/**
 * P2I-R signed-in acceptance: native MT5 reports (HTML, Open XML .xlsx, XML Spreadsheet) uploaded as they are, in a personal build, against
 * the disposable local stack only (CI). Files are synthetic (tests/unit/mt5-report-fixture.ts: real MT5 layout, invented data). Runs after
 * the P2I CSV spec; its account and firm are deleted through the app at the end, so CI's count check is unchanged.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Report Test Broker";
const LABEL = "Report Demo 10K";
const LOGIN = "7001234";
const SERVER = "Synthetic-Live";
const OUT = "artifacts/acceptance/p2i-r";
const REPORT = standardReport(LOGIN, SERVER);
const SHOTS = "artifacts/acceptance/p2i-r2";
/** P2I-R2: the HTML report with a complete broker account summary (balance 10,000, floating −150, equity 9,850, margin 200). */
function withSummary(file: Buffer): Buffer {
  const html = file
    .toString("utf16le")
    .replace(/^\ufeff/, "")
    .replace("2026.12.24 13:55", "2026.12.20 13:55")
    .replace(
      '<td colspan="3">Free Margin:</td><td colspan="2">10 000.00</td></tr>',
      '<td colspan="3">Free Margin:</td><td colspan="2">9 800.00</td></tr><tr align="right"><td colspan="3">Margin:</td><td colspan="2">200.00</td><td></td><td colspan="3">Floating P/L:</td><td colspan="2">-150.00</td></tr><tr align="right"><td colspan="3">Equity:</td><td colspan="2">9 850.00</td></tr>',
    );
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(html, "utf16le")]);
}

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
test.beforeAll(async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  page = await (await browser.newContext()).newPage();
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});
test.afterAll(async () => {
  await page.context().close();
});

async function count(text: string, values: unknown[] = []) {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Synthetic fixtures need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return Number((await db.query(text, values)).rows[0].n);
  } finally {
    await db.end();
  }
}
const MIME = { html: "text/html", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xml: "application/xml", csv: "text/csv" };
const upload = (name: string, buffer: Buffer) =>
  page.getByLabel("MT5 report or CSV file").setInputFiles({ name, mimeType: MIME[name.split(".").pop() as keyof typeof MIME] ?? "application/octet-stream", buffer });
const tab = (name: RegExp) => page.getByRole("group", { name: "Review filter" }).getByRole("button", { name });
const alert = (text: string | RegExp) => page.getByRole("alert").filter({ hasText: text });
/** P2I-R2: the report names its account; the page shows the account it found. */
const detected = () => page.locator(".detail-pair").filter({ hasText: "Detected account" }).first();
/** The row-by-row review is folded unless a decision is needed. */
const openReview = () => page.locator("details.import-details").evaluate((d) => ((d as HTMLDetailsElement).open = true));

async function previewReport(name: string, buffer: Buffer) {
  await open(page, "/imports");
  await upload(name, buffer);
  await expect(page.getByRole("heading", { name: "MT5 report" })).toBeVisible();
  await expect(detected()).toContainText(LABEL);
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: "Preview and review" })).toBeVisible();
  await openReview();
}

test("setup: a demo account with the report's login and server", async () => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(LABEL);
  await page.getByLabel("MT5 account number").fill(LOGIN);
  await page.getByLabel("Exact broker server").fill(SERVER);
  await page.getByLabel("Nominal account size (USD)").fill("10000");
  await page.getByLabel("Prop account stage").selectOption("Free Trial");
  await page.getByLabel("Environment", { exact: true }).selectOption("demo");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();
});

test("HTML report as MT5 saves it: no column mapping, preview, then import of the closed positions with partial closes", async () => {
  await open(page, "/imports");
  await expect(page.getByText("save as HTML or Open XML (.xlsx)", { exact: false })).toBeVisible();
  // P2I-R2: no destination dropdown; upload is the first action and the account is detected from the report.
  await expect(page.getByLabel("Destination account")).toHaveCount(0);
  await upload(`ReportHistory-${LOGIN}.html`, withSummary(reportHtml(REPORT)));
  await expect(page.getByText(`${LOGIN} · ${SERVER} · USD · real`, { exact: true })).toBeVisible();
  await expect(detected()).toContainText(`${LABEL} · login ${LOGIN} · ${SERVER}`);
  await expect(page.getByLabel("Deal ticket")).toHaveCount(0); // no mapping for a report
  await expect(page.getByRole("button", { name: "Preview import" })).toBeDisabled(); // time zone not chosen
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: "Preview and review" })).toBeVisible();
  // The minimal preview: detected account, period, closed trades, net P&L, new and duplicate records.
  await expect(page.locator(".detail-pair").filter({ hasText: "Closed trades" })).toContainText("4");
  await expect(page.locator(".detail-pair").filter({ hasText: "Net P&L" })).toContainText("+$382.15");
  await expect(page.locator(".detail-pair").filter({ hasText: "New / duplicate" })).toContainText("4 new · 0 duplicate");
  await openReview();
  await expect(tab(/^New 4$/)).toBeVisible();
  await expect(tab(/^Not imported 1$/)).toBeVisible();
  await expect(page.getByText("is identical to another position's", { exact: false }).first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/preview-390.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: `${OUT}/preview-1440.png`, fullPage: true });
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(0);

  await page.getByRole("checkbox", { name: /I reviewed this preview/ }).check();
  await page.getByRole("button", { name: "Import 4 trades" }).click();
  await expect(page.locator(".import-result")).toContainText(`4 trades imported into ${LABEL}.`);
  const where = "FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1";
  expect(await count(`SELECT count(*) AS n ${where}`, [LOGIN])).toBe(4);
  expect(await count(`SELECT (sum(t.recorded_net) * 100)::bigint AS n ${where}`, [LOGIN])).toBe(38215);
  expect(await count(`SELECT count(*) AS n FROM app.trade_deals d JOIN app.accounts a ON a.id = d.account_id WHERE a.login = $1`, [LOGIN])).toBe(7);
  expect(await count(`SELECT count(*) AS n FROM app.import_batches WHERE format = 'mt5-report-html-v1'`)).toBe(1);
  await expect(page.getByRole("cell", { name: `ReportHistory-${LOGIN}.html` })).toBeVisible();
});

test("XLSX, XML and CSV of the same history are duplicates: nothing is added twice across formats", async () => {
  for (const [name, buffer] of [
    [`ReportHistory-${LOGIN}.xlsx`, reportXlsx(REPORT)],
    [`ReportHistory-${LOGIN}.xml`, reportSpreadsheetMl(REPORT)],
  ] as const) {
    await previewReport(name, buffer);
    await expect(tab(/^Duplicates 4$/)).toBeVisible();
    await expect(tab(/^New 0$/)).toBeVisible();
  }
  await open(page, "/imports");
  await upload("deals.csv", Buffer.from(`Account:,"${LOGIN} (USD, ${SERVER}, real, Hedge)"\r\n${reportCsv(REPORT)}`, "utf8"));
  await expect(detected()).toContainText(LABEL);
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await openReview();
  await expect(tab(/^Duplicates 4$/)).toBeVisible();
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(4);
});

test("refusals: another login, unsupported type, macros and oversized reports are refused with a reason", async () => {
  await open(page, "/imports");
  await upload("ReportHistory-7005555.html", reportHtml(standardReport("7005555", SERVER)));
  await expect(alert(`No account in your workspace matches MT5 login 7005555 on ${SERVER} (USD)`)).toBeVisible();
  await expect(page.getByRole("link", { name: "Create account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview import" })).toHaveCount(0);
  await upload("report.pdf", Buffer.from("%PDF-1.7"));
  await expect(alert("Choose an MT5 report (.html, .htm, .xlsx, .xml) or a .csv file.")).toBeVisible();
  await upload("ReportHistory.xlsx", reportXlsx(REPORT, [{ name: "xl/vbaProject.bin", data: Buffer.from("macro") }]));
  await expect(alert("macros")).toBeVisible();
  await upload("big.html", Buffer.alloc(11 * 1024 * 1024, 0x20));
  await expect(alert("up to 10 MB")).toBeVisible();
});

test("P2I-R2: the demo account's own page, Overview and Calendar show its imported results; screenshots at 6 widths x 2 themes", async () => {
  test.setTimeout(600_000);
  // D: Account Details of a demo account (the owner's video showed $0.00 and no trades here).
  await open(page, "/accounts");
  await page.getByLabel(`Open ${LABEL}`).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(LABEL);
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  const metric = (name: string) => page.getByRole("group", { name: new RegExp(`^${name}: `) }).first().locator(".metric-val");
  await expect(metric("Realized net P&L")).toHaveText("+$382.15");
  // Broker values come from the report's account summary, saved as an import snapshot.
  await expect(metric("Balance")).toHaveText("$10,000.00");
  await expect(metric("Equity")).toHaveText("$9,850.00");
  await expect(metric("Floating P&L")).toHaveText("−$150.00");
  await expect(page.getByText("Margin $200.00")).toBeVisible();
  await expect(page.getByRole("group", { name: "Calendar mode" })).toHaveCount(0);
  const accountUrl = page.url();
  await page.getByRole("button", { name: "Trade history" }).click();
  await expect(page.getByText("4 saved trades")).toBeVisible();

  // B: a demo Overview shows the four trading cards only.
  await open(page, "/");
  await page.getByLabel("Overview environment").selectOption("demo");
  await expect(page.locator(".axis-overview-clean .metric-label")).toHaveText(["Net P&L", "Win rate", "Profit factor", "Closed trades"]);
  await expect(page.getByLabel("Finance type")).toHaveCount(0);
  // C: Calendar filters in the header, trading P&L only for demo, no scope box or banner.
  await open(page, "/calendar");
  await page.getByLabel("Calendar environment").selectOption("demo");
  await expect(page.getByLabel("Calendar account scope").locator("option", { hasText: `${LABEL} · Demo` })).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Calendar mode" })).toHaveCount(0);
  await expect(page.getByText("Scope:")).toHaveCount(0);
  await expect(page.getByText("Simulated results")).toHaveCount(0);

  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => (t === "light" ? localStorage.setItem("tradeaxis.theme", "light") : localStorage.removeItem("tradeaxis.theme")), theme);
    for (const [name, path] of [["overview", "/"], ["calendar", "/calendar"], ["account", accountUrl], ["imports", "/imports"]] as const) {
      for (const width of [320, 390, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        await open(page, path.replace(/^https?:\/\/[^/]+/, ""));
        if (name === "overview") await page.getByLabel("Overview environment").selectOption("demo");
        if (name === "calendar") await page.getByLabel("Calendar environment").selectOption("demo");
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${theme} ${width}`).toBeLessThanOrEqual(width);
        await page.screenshot({ path: `${SHOTS}/${name}-${theme}-${width}.png` });
      }
    }
  }
  await page.evaluate(() => localStorage.removeItem("tradeaxis.theme"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/");
  await page.getByLabel("Overview environment").selectOption("real");
});

test("a report of 9 MB reaches the server whole, in a request small enough for the hosting provider (P2K.6)", async () => {
  const html = withSummary(reportHtml(REPORT)).toString("utf16le");
  const large = Buffer.from(html.replace("</style>", `${" ".repeat(4_600_000)}</style>`), "utf16le");
  expect(large.length).toBeGreaterThan(9_000_000);
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/imports/preview"));
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/imports/preview"));
  await previewReport("large-report.html", large);
  await expect(tab(/^New 0$/)).toBeVisible(); // every trade is recorded already
  expect((await (await sent).allHeaders())["content-length"]).toMatch(/^\d{1,7}$/);
  expect(Number((await (await sent).allHeaders())["content-length"])).toBeLessThan(4_500_000);
  const { data } = await (await answered).json();
  expect(data.fileSha256).toBe(createHash("sha256").update(large).digest("hex"));
});

test("cleanup through the app: deleting the account removes its imported trades, deals, batches and rows", async () => {
  await open(page, "/accounts");
  await page.getByRole("button", { name: `Delete ${LABEL}` }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
  await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${LABEL}`);
  await confirm.getByRole("button", { name: "Delete account" }).click();
  await expect(page.locator("#account-notice")).toContainText(`${LABEL} was deleted.`);
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  for (const table of ["trades", "trade_deals", "import_batches", "import_rows"]) {
    expect(await count(`SELECT count(*) AS n FROM app.${table}`), table).toBe(0);
  }
});
