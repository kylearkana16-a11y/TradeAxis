import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";
import { readPdf } from "./pdf-text";

/**
 * P2I signed-in acceptance: MT5 deal CSV import in a personal build, against the disposable local stack only (CI). Every file is synthetic,
 * built below with an invented layout and invented tickets; no broker export is used. Runs after the other workspace specs; its accounts
 * (and through them every imported trade, deal, batch and row) are deleted through the app at the end, so CI's count check is unchanged.
 */
const EMAIL = "owner@example.com";
const PASSWORD = "second long password 2";
const FIRM = "Import Test Broker";
const REAL = "Import Real 10K";
const DEMO = "Import Demo 10K";
const OUT = "artifacts/acceptance/p2i";

const now = new Date();
const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const YM = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}`;
const day = (d: number) => `${YM}-${String(d).padStart(2, "0")}`;
const FIRST = day(1);
const LAST = day(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate());
const mt5Day = (d: number) => day(d).replace(/-/g, ".");

test.describe.configure({ mode: "serial", timeout: 300_000 });

let page: Page;
const timings: { step: string; ms: number }[] = [];
const signIn = async () => {
  await open(page, "/login");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
};
const signOut = async () => {
  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
};
test.beforeAll(async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({ acceptDownloads: true });
  await context.addInitScript(() => {
    window.print = () => undefined;
  });
  page = await context.newPage();
  await signIn();
});
test.afterAll(async () => {
  writeFileSync(`${OUT}/timings.json`, JSON.stringify(timings, null, 2));
  await page.context().close();
});

async function sql<T extends Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  const url = process.env.LOCAL_URL;
  if (!url || !/@(127\.0\.0\.1|localhost):54322\//.test(url)) throw new Error("Synthetic fixtures need the disposable local stack (LOCAL_URL).");
  const db = new Client(url);
  await db.connect();
  try {
    return (await db.query(text, values)).rows as T[];
  } finally {
    await db.end();
  }
}
const count = async (text: string, values: unknown[] = []) => Number((await sql<{ n: string }>(text, values))[0].n);
async function timed<T>(step: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await run();
  timings.push({ step, ms: Math.round(performance.now() - start) });
  return result;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const value = (name: string, within: Page | Locator = page) => within.getByRole("group", { name: new RegExp(`^${esc(name)}: `) }).first().locator(".metric-val");
const allTime = () => page.getByLabel("Date range", { exact: true }).selectOption("all");
const rows = () => page.getByRole("button", { name: /^Open journal for/ });

/* ---------- synthetic deal files ---------- */

const HEADER = ["Time", "Deal", "Order", "Symbol", "Type", "Direction", "Volume", "Price", "S / L", "T / P", "Commission", "Fee", "Swap", "Profit", "Position", "Comment"];
type Deal = Partial<Record<(typeof HEADER)[number], string>>;
const csv = (deals: Deal[]) => [HEADER.join(","), ...deals.map((d) => HEADER.map((h) => d[h] ?? "").join(","))].join("\r\n");
/** A closed position: opened at 01:00 and closed at 03:00 UTC on day `d` of the previous month (11:00 in Manila, the same trading day). */
function closed(n: number, d: number, profit: string, side: "buy" | "sell" = "buy", symbol = "XAUUSD"): Deal[] {
  const base = { Position: String(n), Symbol: symbol, Commission: "-3.50" };
  return [
    { ...base, Time: `${mt5Day(d)} 01:00:00`, Deal: String(n * 10), Order: String(n * 10), Type: side, Direction: "in", Volume: "0.50", Price: "2650.12", Fee: "0.00", Swap: "0.00", Profit: "0.00" },
    { ...base, Time: `${mt5Day(d)} 03:00:00`, Deal: String(n * 10 + 1), Order: String(n * 10 + 1), Type: side === "buy" ? "sell" : "buy", Direction: "out", Volume: "0.50", Price: "2655.62", Fee: "-0.25", Swap: "-1.10", Profit: profit },
  ];
}
const balance: Deal = { Time: `${mt5Day(1)} 00:30:00`, Deal: "77", Type: "balance", Profit: "10000.00", Commission: "0", Fee: "0", Swap: "0", Comment: "Deposit" };
const stillOpen: Deal = { Time: `${mt5Day(20)} 01:00:00`, Deal: "9103", Order: "9103", Symbol: "EURUSD", Type: "buy", Direction: "in", Volume: "1.00", Price: "1.08", Commission: "-5.00", Fee: "0", Swap: "0", Profit: "0", Position: "9103" };
// Net per position = profit - 7.00 commission - 0.25 fee - 1.10 swap. 275 -> 266.65; -120 -> -128.35. Real month total 138.30.
const MAIN = csv([balance, ...closed(9101, 3, "275.00"), ...closed(9102, 9, "-120.00", "sell"), stillOpen]);
const file = (name: string, text: string) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text, "utf8") });
/** P2I-R2: the account is detected from the file. A CSV names it in an MT5 "Account:" line above its table. */
const LOGINS: Record<string, string> = { [REAL]: "90000031", [DEMO]: "90000032" };
const named = (label: string, text: string) => `Account:,"${LOGINS[label] ?? label} (USD, Import-Server, real, Hedge)"\r\n${text}`;
/** The row-by-row review is folded unless a decision is needed. */
const openReview = () => page.locator("details.import-details").evaluate((d) => ((d as HTMLDetailsElement).open = true));

async function addAccount(label: string, login: string, demo: boolean) {
  await open(page, "/accounts/connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByLabel("Prop firm or broker name").fill(FIRM);
  await page.getByLabel("Account name / plan").fill(label);
  await page.getByLabel("MT5 account number").fill(login);
  await page.getByLabel("Exact broker server").fill("Import-Server");
  await page.getByLabel("Nominal account size (USD)").fill("10000");
  if (demo) {
    await page.getByLabel("Prop account stage").selectOption("Free Trial");
    await page.getByLabel("Environment", { exact: true }).selectOption("demo");
  }
  await page.getByRole("button", { name: "Save account" }).click();
  await expect(page.getByRole("status").filter({ hasText: "manual / not connected" })).toBeVisible();
}


/** Opens Imports, uploads the file (which names its account), checks the detected account, sets UTC and previews. */
async function preview(label: string, name: string, text: string) {
  await open(page, "/imports");
  await page.getByLabel("CSV file").setInputFiles(file(name, named(label, text)));
  await expect(page.locator(".detail-pair").filter({ hasText: "Detected account" }).first()).toContainText(label);
  await page.getByLabel("Broker server time zone").selectOption("UTC");
  await timed(`preview ${name}`, async () => {
    await page.getByRole("button", { name: "Preview import" }).click();
    await expect(page.getByRole("heading", { name: "Preview and review" })).toBeVisible();
  });
  await openReview();
}
/** The review filter is a group of pressed-state buttons (Tabs primitive), not ARIA tabs. */
const tab = (name: RegExp) => page.getByRole("group", { name: "Review filter" }).getByRole("button", { name });
async function confirmImport(trades: number) {
  await page.getByRole("checkbox", { name: /I reviewed this preview/ }).check();
  await timed(`confirm ${trades} trades`, async () => {
    await page.getByRole("button", { name: `Import ${trades} trade${trades === 1 ? "" : "s"}` }).click();
    await expect(page.locator(".import-result")).toBeVisible();
  });
}

/* ---------- tests ---------- */

test("setup: one real and one demo account, nothing imported yet", async () => {
  await addAccount(REAL, LOGINS[REAL], false);
  await addAccount(DEMO, LOGINS[DEMO], true);
  await open(page, "/imports");
  await expect(page.getByText("No imports yet.")).toBeVisible();
  // Y: there is still no way to create a trade by hand.
  await expect(page.getByRole("button", { name: /add (manual )?trade|new trade|record trade/i })).toHaveCount(0);
});

test("A/K/Z: preview shows new, open, invalid and balance rows; nothing is saved before confirmation; import saves closed positions only", async () => {
  await preview(REAL, "deals.csv", MAIN);
  // Suggested columns from the header names; the owner can change each one.
  await expect(page.getByLabel("Deal ticket")).toHaveValue("1");
  await expect(tab(/^New 2$/)).toBeVisible();
  await expect(tab(/^Not imported 1$/)).toBeVisible();
  await expect(page.getByText("Still open: 0 of 1 lots closed.", { exact: false })).toBeVisible();
  await expect(page.getByText("balance operation: not a trade, not added to the financial ledger", { exact: false })).toBeVisible();
  expect(await count("SELECT count(*) AS n FROM app.trades WHERE import_batch_id IS NOT NULL")).toBe(0);
  expect(await count("SELECT count(*) AS n FROM app.import_batches")).toBe(0);

  await confirmImport(2);
  await expect(page.locator(".import-result")).toContainText("2 trades imported into Import Real 10K.");
  await expect(page.locator(".import-result")).toContainText("1 position not imported.");
  await expect(page.locator(".import-result")).toContainText("1 balance operation left out of trades and Finances.");
  const saved = await sql<{ key: string; net: string; source: string | null; strategy: string | null; risk: string | null }>(
    "SELECT external_key AS key, recorded_net::text AS net, source_timezone AS source, strategy_id AS strategy, initial_risk::text AS risk FROM app.trades WHERE import_batch_id IS NOT NULL ORDER BY external_key",
  );
  expect(saved).toEqual([
    { key: "POSITION:9101", net: "266.65", source: "UTC", strategy: null, risk: null },
    { key: "POSITION:9102", net: "-128.35", source: "UTC", strategy: null, risk: null },
  ]);
  expect(await count("SELECT count(*) AS n FROM app.trade_deals")).toBe(4);
  expect(await count("SELECT count(*) AS n FROM app.ledger_entries")).toBe(0);
  // History row for the confirmed import.
  await expect(page.getByRole("cell", { name: "deals.csv" })).toBeVisible();
});

test("U/J: imported trades update Journal, Calendar, Analytics and Reports from the same records; realized R is N/A", async () => {
  await open(page, "/journal");
  await allTime();
  await expect(rows()).toHaveCount(2);
  await expect(value("Realized net P&L")).toHaveText("+$138.30");
  await rows().first().click();
  await expect(page.getByText("CSV import · not verified")).toBeVisible();
  await expect(page.getByText("Realized R").first()).toBeVisible();

  await open(page, `/calendar/month/${YM}`);
  await expect(value("Net P&L")).toHaveText("+$138.30");
  const weeks = await page.getByRole("group", { name: /^Week total, / }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  const amount = (label: string) => {
    const m = /: ([+−-]?)\$([\d,]+(?:\.\d+)?)/.exec(label);
    return m ? (m[1] === "−" || m[1] === "-" ? -1 : 1) * Number(m[2].replace(/,/g, "")) : 0;
  };
  expect(Math.round(weeks.reduce((sum, w) => sum + amount(w), 0) * 100) / 100, weeks.join(" | ")).toBe(138.3);

  await open(page, "/analytics");
  await allTime();
  await expect(value("Realized net P&L")).toHaveText("+$138.30");

  await open(page, "/reports");
  await page.getByLabel("Report type").selectOption("portfolio");
  await page.getByLabel("From", { exact: true }).fill(FIRST);
  await page.getByLabel("To", { exact: true }).fill(LAST);
  await expect(value("Realized net P&L", page.locator(".report-preview"))).toHaveText("+$138.30");

  // V: the CSV and the printed PDF carry the same figure.
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const exported = readFileSync(await (await pending).path(), "utf8");
  writeFileSync(`${OUT}/portfolio.csv`, exported);
  expect(exported).toContain("138.30");
  expect(exported).not.toMatch(/(^|,)"?[=+@]/m);
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Print / Save PDF" }).click()]);
  await popup.waitForLoadState();
  const bytes = await popup.pdf({ format: "A4", printBackground: true });
  writeFileSync(`${OUT}/portfolio-A4.pdf`, bytes);
  expect((await readPdf(bytes)).text.replace(/\s/g, "")).toContain("+$138.30");
  await popup.close();
});

test("B/P: the same file again shows duplicates only; cancel leaves everything as it was", async () => {
  await preview(REAL, "deals-again.csv", MAIN);
  await expect(tab(/^New 0$/)).toBeVisible();
  await expect(tab(/^Duplicates 2$/)).toBeVisible();
  const before = await count("SELECT count(*) AS n FROM app.import_batches");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Preview and review" })).toHaveCount(0);
  expect(await count("SELECT count(*) AS n FROM app.import_batches")).toBe(before);
  expect(await count("SELECT count(*) AS n FROM app.trades WHERE import_batch_id IS NOT NULL")).toBe(2);
});

test("S: a possible match with a historical manual trade needs the owner's decision; its journal is kept", async () => {
  const [manual] = await sql<{ id: string }>(
    `INSERT INTO app.trades (workspace_id, account_id, trading_day, closed_at, source_timezone, symbol, direction, recorded_net, initial_risk)
     SELECT workspace_id, id, $2::date, ($2 || 'T03:30:00Z')::timestamptz, 'Asia/Manila', 'XAUUSD', 'Buy', 250.00, 100.00 FROM app.accounts WHERE label = $1 RETURNING id`,
    [REAL, day(16)],
  );
  await sql("INSERT INTO app.journal_entries (workspace_id, trade_id, notes, lesson) SELECT workspace_id, id, 'Manual notes', 'Manual lesson' FROM app.trades WHERE id = $1", [manual.id]);
  const before = await sql("SELECT t.recorded_net::text, t.initial_risk::text, j.notes, j.lesson FROM app.trades t JOIN app.journal_entries j ON j.trade_id = t.id WHERE t.id = $1", [manual.id]);

  await preview(REAL, "overlap.csv", csv([...closed(9102, 9, "-120.00", "sell"), ...closed(9104, 16, "260.00")]));
  await expect(tab(/^Possible matches 1$/)).toBeVisible();
  await expect(tab(/^Duplicates 1$/)).toBeVisible();
  const box = page.getByRole("checkbox", { name: /I reviewed this preview/ });
  await expect(box).toBeDisabled();
  await page.getByLabel("Decision for position 9104").selectOption("keep");
  await confirmImport(0);
  await expect(page.locator(".import-result")).toContainText("1 possible match kept as the existing manual trade.");
  expect(await sql("SELECT t.recorded_net::text, t.initial_risk::text, j.notes, j.lesson FROM app.trades t JOIN app.journal_entries j ON j.trade_id = t.id WHERE t.id = $1", [manual.id])).toEqual(before);
  expect(await count("SELECT count(*) AS n FROM app.trades WHERE external_key = 'POSITION:9104'")).toBe(0);
});

test("T: a demo import stays out of real results", async () => {
  await preview(DEMO, "demo.csv", csv(closed(9201, 5, "1000.00")));
  await confirmImport(1);
  await open(page, "/journal");
  await allTime();
  await expect(page.getByLabel("Journal environment")).toHaveValue("real");
  await expect(value("Realized net P&L")).toHaveText("+$388.30"); // 138.30 imported + 250.00 historical manual trade
  await page.getByLabel("Journal environment").selectOption("demo");
  await expect(rows()).toHaveCount(1);
  await expect(value("Realized net P&L")).toHaveText("+$991.65");
  await page.getByLabel("Journal environment").selectOption("real");
});

test("N/L: wrong type, oversized file, bad values and missing settings are refused with a reason", async () => {
  await open(page, "/imports");
  // P2I-R2: a CSV that names no account, or an account this workspace does not have, is refused before any preview.
  await page.getByLabel("CSV file").setInputFiles(file("ReportHistory-90000031.csv", MAIN));
  await expect(page.getByRole("alert").filter({ hasText: "does not name its MT5 account" })).toBeVisible();
  await page.getByLabel("CSV file").setInputFiles(file("unknown.csv", named("12345", MAIN)));
  await expect(page.getByRole("alert").filter({ hasText: "No account in your workspace matches MT5 login 12345" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/accounts");
  await expect(page.getByRole("button", { name: "Preview import" })).toHaveCount(0);
  await page.getByLabel("CSV file").setInputFiles({ name: "deals.txt", mimeType: "text/plain", buffer: Buffer.from(MAIN) });
  await expect(page.getByRole("alert").filter({ hasText: "Choose an MT5 report (.html, .htm, .xlsx, .xml) or a .csv file." })).toBeVisible(); // Next.js adds its own (empty) route announcer alert
  await page.getByLabel("CSV file").setInputFiles(file("huge.csv", MAIN + "\r\n" + "x".repeat(1024 * 1024)));
  await expect(page.getByRole("alert").filter({ hasText: "up to 1 MB" })).toBeVisible();
  await page.getByLabel("CSV file").setInputFiles(file("bad.csv", named(REAL, csv([{ ...closed(9301, 4, "1.00")[0], Volume: "abc" }, { ...closed(9302, 4, "1.00")[0], Time: "31.12.2026 01:00" }]))));
  // P2I-R2: the zone of the account's last import is offered again.
  await expect(page.getByLabel("Broker server time zone")).toHaveValue("UTC");
  await page.getByRole("button", { name: "Preview import" }).click();
  await openReview();
  await expect(page.getByText('Volume is not a number: "abc".')).toBeVisible();
  await expect(page.getByText('Time "31.12.2026 01:00" does not match the chosen date order.')).toBeVisible();
  await expect(page.getByRole("button", { name: "Import 0 trades" })).toBeDisabled();
});

test("performance: 1,000 closed positions (2,000 deals) preview and import with progress, once", async () => {
  test.setTimeout(600_000);
  // GBPUSD: test S left a historical manual XAUUSD Buy on day 16, which would rightly make every XAUUSD Buy that day a possible match.
  const deals = Array.from({ length: 1000 }, (_, i) => closed(100_000 + i, 1 + (i % 27), i % 3 ? "12.50" : "-8.25", "buy", "GBPUSD")).flat();
  await preview(REAL, "large.csv", csv(deals));
  await expect(tab(/^New 1000$/)).toBeVisible();
  await page.getByRole("checkbox", { name: /I reviewed this preview/ }).check();
  await timed("confirm 1000 trades", async () => {
    await page.getByRole("button", { name: "Import 1000 trades" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Importing in one transaction" })).toBeVisible();
    await expect(page.locator(".import-result")).toContainText("1000 trades imported", { timeout: 120_000 });
  });
  expect(await count("SELECT count(*) AS n FROM app.trades WHERE external_key LIKE 'POSITION:1%' AND length(external_key) = 15")).toBe(1000);
  await timed("journal navigation after 1000 imported trades", async () => {
    await open(page, "/journal");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trade journal");
  });
});

test("W: imports persist after sign-out and sign-in", async () => {
  await signOut();
  await signIn();
  await open(page, "/imports");
  for (const name of ["deals.csv", "overlap.csv", "demo.csv", "large.csv"]) await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
  await open(page, `/calendar/month/${YM}`);
  await expect(value("Net P&L")).not.toHaveText("$0.00");
});

for (const mode of ["light", "dark"] as const) {
  test(`X responsive ${mode}: import preview at 320, 390, 768, 1024, 1440 and 1920 px`, async () => {
    test.setTimeout(300_000);
    await page.evaluate((m) => (m === "light" ? localStorage.setItem("tradeaxis.theme", "light") : localStorage.removeItem("tradeaxis.theme")), mode);
    await page.setViewportSize({ width: 1440, height: 900 });
    await preview(REAL, "responsive.csv", csv([...closed(9101, 3, "275.00"), ...closed(123456789012, 4, "1.00"), stillOpen]));
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(mode);
    for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const problems = await page.evaluate(() => {
        const out: string[] = [];
        const doc = document.documentElement;
        if (doc.scrollWidth - doc.clientWidth > 0) out.push(`page overflow ${doc.scrollWidth - doc.clientWidth}px`);
        for (const el of document.querySelectorAll<HTMLElement>(".page-panel button, .page-panel select, .page-panel input:not([type=file])")) {
          if (el.offsetParent === null) continue;
          const r = el.getBoundingClientRect();
          if (r.left < -1 || r.right > window.innerWidth + 1) out.push(`control off-screen: ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30)}`);
        }
        // Long tickets stay readable: the full identifier is in the table, never cut by an ellipsis.
        const ticket = [...document.querySelectorAll("td")].find((td) => td.textContent === "123456789012");
        if (!ticket) out.push("long ticket missing");
        else if (getComputedStyle(ticket).textOverflow === "ellipsis") out.push("long ticket truncated");
        return out;
      });
      expect(problems, `${width}-${mode}`).toEqual([]);
      await page.screenshot({ path: `${OUT}/preview-${width}-${mode}.png` });
    }
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.setViewportSize({ width: 1440, height: 900 });
  });
}

test("cleanup through the app: deleting the accounts removes every imported trade, deal, batch and row", async () => {
  await page.evaluate(() => localStorage.removeItem("tradeaxis.theme"));
  for (const label of [REAL, DEMO]) {
    await open(page, "/accounts");
    await page.getByRole("button", { name: `Delete ${label}` }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete account permanently?" });
    await confirm.getByLabel("Enter this text exactly to confirm").fill(`DELETE ${label}`);
    await confirm.getByRole("button", { name: "Delete account" }).click();
    await expect(page.locator("#account-notice")).toContainText(`${label} was deleted.`);
  }
  await open(page, "/prop-firms");
  await page.getByRole("button", { name: `Delete ${FIRM}` }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete firm" }).click();
  await page.reload();
  for (const table of ["trades", "trade_deals", "import_batches", "import_rows", "journal_entries", "ledger_entries"]) {
    expect(await count(`SELECT count(*) AS n FROM app.${table}`), table).toBe(0);
  }
});
