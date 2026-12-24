import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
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
const LABEL = "Report Real 10K";
const LOGIN = "7001234";
const SERVER = "Synthetic-Live";
const OUT = "artifacts/acceptance/p2i-r";
const REPORT = standardReport(LOGIN, SERVER);

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
test.beforeAll(async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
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
async function choose(select: Locator, text: string) {
  const option = await select.locator("option", { hasText: text }).first().getAttribute("value");
  if (option === null) throw new Error(`No option ${text}`);
  await select.selectOption(option);
}
const MIME = { html: "text/html", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xml: "application/xml", csv: "text/csv" };
const upload = (name: string, buffer: Buffer) =>
  page.getByLabel("MT5 report or CSV file").setInputFiles({ name, mimeType: MIME[name.split(".").pop() as keyof typeof MIME] ?? "application/octet-stream", buffer });
const tab = (name: RegExp) => page.getByRole("group", { name: "Review filter" }).getByRole("button", { name });
const alert = (text: string | RegExp) => page.getByRole("alert").filter({ hasText: text });

async function previewReport(name: string, buffer: Buffer) {
  await open(page, "/imports");
  await choose(page.getByLabel("Destination account"), LABEL);
  await upload(name, buffer);
  await expect(page.getByRole("heading", { name: "MT5 report" })).toBeVisible();
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: "Preview and review" })).toBeVisible();
}

test("setup: an account with the report's login and server", async () => {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(LABEL);
  await page.getByLabel("MT5 account number").fill(LOGIN);
  await page.getByLabel("Exact broker server").fill(SERVER);
  await page.getByLabel("Nominal account size (USD)").fill("10000");
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();
});

test("HTML report as MT5 saves it: no column mapping, preview, then import of the closed positions with partial closes", async () => {
  await open(page, "/imports");
  await expect(page.getByText("save it as HTML or Open XML (.xlsx)", { exact: false })).toBeVisible();
  await choose(page.getByLabel("Destination account"), LABEL);
  await upload(`ReportHistory-${LOGIN}.html`, reportHtml(REPORT));
  await expect(page.getByText(`${LOGIN} · ${SERVER} · USD · real · Hedge`)).toBeVisible();
  await expect(page.getByLabel("Deal ticket")).toHaveCount(0); // no mapping for a report
  await expect(page.getByRole("button", { name: "Preview import" })).toBeDisabled(); // time zone not chosen
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("heading", { name: "Preview and review" })).toBeVisible();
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
  await choose(page.getByLabel("Destination account"), LABEL);
  await upload("deals.csv", Buffer.from(reportCsv(REPORT), "utf8"));
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(tab(/^Duplicates 4$/)).toBeVisible();
  expect(await count("SELECT count(*) AS n FROM app.trades t JOIN app.accounts a ON a.id = t.account_id WHERE a.login = $1", [LOGIN])).toBe(4);
});

test("refusals: another login, unsupported type, macros and oversized reports are refused with a reason", async () => {
  await open(page, "/imports");
  await choose(page.getByLabel("Destination account"), LABEL);
  await upload("ReportHistory-7005555.html", reportHtml(standardReport("7005555", SERVER)));
  await expect(alert("This report is for MT5 login 7005555")).toBeVisible();
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await expect(page.getByRole("button", { name: "Preview import" })).toBeDisabled();
  await upload("report.pdf", Buffer.from("%PDF-1.7"));
  await expect(alert("Choose an MT5 report (.html, .htm, .xlsx, .xml) or a .csv file.")).toBeVisible();
  await upload("ReportHistory.xlsx", reportXlsx(REPORT, [{ name: "xl/vbaProject.bin", data: Buffer.from("macro") }]));
  await expect(alert("macros")).toBeVisible();
  await upload("big.html", Buffer.alloc(11 * 1024 * 1024, 0x20));
  await expect(alert("up to 10 MB")).toBeVisible();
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
