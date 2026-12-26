import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";
import { open } from "../e2e/hydrated";
import { makePng } from "../auth/png";

/** P2K.5: two synthetic people register, are onboarded, stay apart and leave, against real Auth and Storage of the disposable stack. */
const MAIL = process.env.MAIL_URL ?? "http://127.0.0.1:54324";
const SHOTS = "artifacts/acceptance/p2k5-registration";
const RUN = Date.now().toString(36);
const ANA = { email: `ana-${RUN}@example.com`, password: "violet harbor 12 lamp" };
const BEN = { email: `ben-${RUN}@example.com`, password: "copper meadow 34 kite" };
const NEXT = "silver canyon 56 drum";

test.describe.configure({ mode: "serial", timeout: 120_000 });

let ana: Page;
let ben: Page;
let sql: Client;
const contexts: BrowserContext[] = [];
const ids = { workspace: "", user: "", account: randomUUID(), trade: randomUUID(), strategy: randomUUID(), file: "" };
const one = async (text: string, values: unknown[] = []) => (await sql.query(text, values)).rows[0];

test.beforeAll(async ({ browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  const url = process.env.LOCAL_URL ?? "";
  if (new URL(url).hostname !== "127.0.0.1") throw new Error("Synthetic fixtures need the disposable local stack (LOCAL_URL).");
  sql = new Client(url);
  await sql.connect();
  for (let i = 0; i < 2; i++) contexts.push(await browser.newContext());
  [ana, ben] = await Promise.all(contexts.map((c) => c.newPage()));
});
test.afterAll(async () => {
  await sql.end();
  await Promise.all(contexts.map((c) => c.close()));
});

interface Mail { ID: string; Subject: string; To: { Address: string }[] }
const inbox = async (to: string): Promise<Mail[]> => (await (await fetch(`${MAIL}/api/v1/messages`)).json()).messages.filter((m: Mail) => m.To[0].Address === to);
/** The newest message to an address, once it has more than `before`. */
async function mailTo(to: string, before = 0) {
  await expect.poll(async () => (await inbox(to)).length, { timeout: 15_000 }).toBeGreaterThan(before);
  const [{ ID, Subject }] = await inbox(to);
  const { HTML } = await (await fetch(`${MAIL}/api/v1/message/${ID}`)).json();
  return { subject: Subject, html: HTML as string, link: (HTML as string).match(/href="([^"]+)"/)![1].replaceAll("&amp;", "&") };
}
async function register(page: Page, email: string) {
  await open(page, "/register");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Request received.")).toBeVisible();
}
async function choosePassword(page: Page, password: string, repeated = password) {
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Repeat password").fill(repeated);
  await page.getByRole("button", { name: "Create account" }).click();
}
async function signIn(page: Page, email: string, password: string) {
  await open(page, "/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}
async function accept(page: Page) {
  for (const label of [/Terms of Service/, /Privacy Policy/, /stores and processes/]) await page.getByLabel(label).check();
  await page.getByRole("button", { name: "Accept and continue" }).click();
}
async function shot(page: Page, name: string) {
  // The layout eases when the window changes size, which a full-page picture does too.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: !name.includes("welcome"), animations: "disabled" });
  await page.emulateMedia({ reducedMotion: null });
}
/** Dark, light and phone. */
async function shots(page: Page, name: string) {
  await shot(page, `${name}-dark`);
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await shot(page, `${name}-light`);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} fits a phone`).toBeLessThanOrEqual(390);
  await shot(page, `${name}-phone`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
}
const overview = (page: Page) => expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");

test("registration asks for an address only, and answers a wrong or trapped one safely", async () => {
  await open(ana, "/login");
  await ana.getByRole("link", { name: "Create account" }).click();
  await expect(ana).toHaveURL("/register");
  await ana.waitForLoadState("networkidle");
  await shots(ana, "1-register");
  await ana.getByLabel("Email address").fill("someone@localhost");
  await ana.getByRole("button", { name: "Create account" }).click();
  await expect(ana.getByRole("alert").filter({ hasText: "complete email address" })).toBeVisible();
  // A program that fills in every field gets the usual answer and no message.
  const bot = `bot-${RUN}@example.com`;
  await ana.locator("input[name=website]").evaluate((e: HTMLInputElement) => (e.value = "https://spam.example"));
  await ana.getByLabel("Email address").fill(bot);
  await ana.getByRole("button", { name: "Create account" }).click();
  await expect(ana.getByText("Request received.")).toBeVisible();
  await ana.waitForTimeout(1_500);
  expect(await inbox(bot)).toHaveLength(0);
});

test("the emailed link changes nothing when opened; the button behind it creates the account once", async ({ request }) => {
  await register(ana, ANA.email);
  await expect(ana.getByRole("button", { name: /Send again in/ })).toBeDisabled();
  const mail = await mailTo(ANA.email);
  expect(mail.subject).toBe("Confirm your TradeAxis email address");
  expect(new URL(mail.link).pathname).toBe("/auth/confirm");
  // A mail scanner opens it first, twice.
  for (let i = 0; i < 2; i++) expect((await request.get(mail.link)).status()).toBe(200);
  // Before that nobody can sign in, whatever they know.
  await signIn(ben, ANA.email, ANA.password);
  await expect(ben.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();

  await open(ana, mail.link);
  await expect(ana.getByRole("heading", { name: "Choose a password" })).toBeVisible();
  await shots(ana, "2-choose-password");
  await choosePassword(ana, "password1234");
  await expect(ana.getByRole("alert").filter({ hasText: "easy to guess" })).toBeVisible();
  await choosePassword(ana, ANA.password, "something else 1");
  await expect(ana.getByRole("alert").filter({ hasText: "do not match" })).toBeVisible();
  await choosePassword(ana, ANA.password);
  await expect(ana).toHaveURL("/login?notice=created");
  // The link is used up, and it signed nobody in.
  await open(ana, mail.link);
  await choosePassword(ana, ANA.password);
  await expect(ana).toHaveURL("/register?notice=link");
  await expect(ana.getByText("already used")).toBeVisible();
});

test("an address that has an account gets the same answer and no message", async () => {
  test.setTimeout(150_000);
  await ben.waitForTimeout(61_000);
  const before = (await inbox(ANA.email)).length;
  await register(ben, ANA.email);
  await ben.waitForTimeout(2_000);
  expect((await inbox(ANA.email)).filter((m) => m.Subject.startsWith("Confirm"))).toHaveLength(1);
  expect((await inbox(ANA.email)).length).toBe(before);
  // Another message within the minute is refused in the same words for every address.
  await register(ben, BEN.email);
  await open(ben, "/register");
  await ben.getByLabel("Email address").fill(BEN.email);
  await ben.getByRole("button", { name: "Create account" }).click();
  await expect(ben.getByRole("alert").filter({ hasText: "Too many attempts" })).toBeVisible();
  // Sending it again replaces the first link.
  const first = await mailTo(BEN.email);
  await ben.waitForTimeout(61_000);
  await register(ben, BEN.email);
  const second = await mailTo(BEN.email, 1);
  await open(ben, first.link);
  await choosePassword(ben, BEN.password);
  await expect(ben).toHaveURL("/register?notice=link");
  await open(ben, second.link);
  await choosePassword(ben, BEN.password);
  await expect(ben).toHaveURL("/login?notice=created");
});

test("nothing opens before the required documents are accepted, each on its own", async () => {
  await signIn(ana, ANA.email, ANA.password);
  await expect(ana.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await expect(ana.locator("input[type=checkbox]:checked")).toHaveCount(0);
  await expect(ana.getByRole("button", { name: "Accept and continue" })).toBeDisabled();
  await open(ana, "/journal");
  await expect(ana.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await expect(ana.locator("#sidebar")).toHaveCount(0);
  await shots(ana, "3-consent");
  await accept(ana);
  await expect(ana.locator("#sidebar")).toHaveCount(1);
  ids.user = (await one("SELECT id FROM auth.users WHERE email = $1", [ANA.email]).catch(() => one("SELECT user_id AS id FROM app.user_consents ORDER BY recorded_at DESC LIMIT 1"))).id;
  const { rows } = await sql.query("SELECT document, granted FROM app.user_consents WHERE user_id = $1 ORDER BY 1", [ids.user]);
  expect(rows).toEqual(["privacy", "processing", "terms"].map((document) => ({ document, granted: true })));
  ids.workspace = (await one("SELECT id FROM app.workspaces WHERE owner_id = $1", [ids.user])).id;
});

test("the welcome window saves what is given; closing asks again, skipping does not", async () => {
  await open(ana, "/");
  const welcome = ana.getByTestId("welcome");
  await expect(welcome).toBeVisible();
  await shots(ana, "4-welcome");
  await ana.keyboard.press("Escape");
  await expect(welcome).toHaveCount(0);
  await open(ana, "/");
  await welcome.getByLabel("First name").fill("Ana");
  await welcome.getByLabel("Last name").fill("Cruz");
  await welcome.getByLabel("Username").fill("a");
  await welcome.getByLabel("Reporting currency").selectOption("PHP");
  await welcome.getByLabel("Time zone").selectOption("Europe/London");
  await welcome.getByLabel("How did you hear").selectOption("friend");
  await welcome.getByRole("button", { name: "Save and continue" }).click();
  await expect(welcome.getByRole("alert")).toContainText("3 to 20");
  await expect(welcome.getByLabel("First name")).toHaveValue("Ana");
  await welcome.getByLabel("Username").fill(`ana_${RUN}`);
  await welcome.getByRole("button", { name: "Save and continue" }).click();
  await expect(welcome).toHaveCount(0);
  await expect(ana.locator("#sidebar")).toContainText("Ana Cruz");
  await open(ana, "/settings");
  await expect(welcome).toHaveCount(0);
  await expect(ana.getByLabel("Username")).toHaveValue(`ana_${RUN}`);
  await expect(ana.getByLabel("Time zone")).toHaveValue("Europe/London");
  await ana.getByLabel("Trading style").fill("Swing trading");
  await ana.getByRole("button", { name: "Save changes" }).click();
  await expect(ana.getByText("Profile saved.")).toBeVisible();
  await open(ana, "/settings");
  await expect(ana.getByLabel("Trading style")).toHaveValue("Swing trading");
  await shots(ana, "5-profile");

  await signIn(ben, BEN.email, BEN.password);
  await accept(ben);
  await ben.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
  await expect(ben.getByTestId("welcome")).toHaveCount(0);
  await open(ben, "/");
  await overview(ben);
  await expect(ben.getByTestId("welcome")).toHaveCount(0);
});

test("the getting-started guide follows saved records, hides and comes back", async () => {
  await open(ana, "/");
  const guide = ana.getByTestId("getting-started");
  await expect(guide).toContainText("1 of 6 done");
  await shots(ana, "6-overview-guide");
  await guide.getByRole("link", { name: "Explore Journal and Analytics" }).click();
  await expect(ana).toHaveURL("/analytics");
  await open(ana, "/");
  await expect(guide).toContainText("2 of 6 done");
  // The screen changes at once; a full page load right after would cut the save off.
  const saved = (hidden: boolean) => expect.poll(async () => (await one("SELECT guide_hidden FROM app.user_profiles WHERE id = $1", [ids.user])).guide_hidden).toBe(hidden);
  await guide.getByRole("button", { name: "Hide getting started" }).click();
  await expect(guide).toHaveCount(0);
  await saved(true);
  await open(ana, "/settings?tab=workspace");
  await ana.getByLabel("Show getting started").check();
  await saved(false);
  await open(ana, "/");
  await expect(guide).toBeVisible();
});

test("a tester has every feature and the full capacity, free of charge", async () => {
  for (const [path, title] of [["/accounts", "Accounts"], ["/analytics", "Analytics"], ["/calendar", "Calendar"], ["/certificates", "Certificates"], ["/finances", "Finances"], ["/imports", "Import"], ["/journal", "Trade journal"], ["/reports", "Reports"], ["/strategies", "Strategies"]] as const) {
    await open(ana, path);
    await expect(ana.getByRole("heading", { level: 1 }), path).toContainText(title);
    await expect(ana.locator("main"), path).not.toContainText(/upgrade|subscri|free trial|payment method|\$14\.99|\$29\.99/i);
  }
  await open(ana, "/settings?tab=workspace");
  await expect(ana.getByText("8 accounts, 8 free")).toBeVisible();
  await expect(ana.getByText("of 100 MB")).toBeVisible();
});

test("MT5 asks for its own consent before the first connection", async () => {
  await sql.query("INSERT INTO app.accounts (id, workspace_id, provider_name, label, type, status, login, server, server_key) VALUES ($1, $2, 'Synthetic', 'Ana Live', 'Personal Live', 'Active', '7101', 'Synthetic-Live', 'synthetic-live')", [ids.account, ids.workspace]);
  await sql.query("INSERT INTO app.trades (id, workspace_id, account_id, trading_day, symbol, direction, recorded_net) VALUES ($1, $2, $3, '2026-12-01', 'ANAUSD', 'Buy', 12.34)", [ids.trade, ids.workspace, ids.account]);
  await sql.query("INSERT INTO app.strategies (id, workspace_id, name, name_key) VALUES ($1, $2, 'Ana Plan', 'ana plan')", [ids.strategy, ids.workspace]);
  await open(ana, "/accounts/connections");
  await ana.getByRole("button", { name: "Connect MT5" }).first().click();
  const panel = ana.getByTestId("mt5-connect-panel");
  await expect(panel.getByTestId("sync-consent")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Generate Connection Code" })).toHaveCount(0);
  await panel.getByRole("checkbox").check();
  await panel.getByRole("button", { name: "Agree and continue" }).click();
  await expect(panel.getByText("Which accounts do you want to connect?")).toBeVisible();
});

test("two users never reach each other's records, files or actions", async () => {
  await open(ana, "/settings");
  await ana.locator("input[type=file]").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: makePng(5, 64, 64) });
  await expect(ana.getByText("Profile photo saved.")).toBeVisible({ timeout: 30_000 });
  ids.file = (await one("SELECT id FROM app.files WHERE workspace_id = $1 AND status = 'ready'", [ids.workspace])).id;

  // Direct addresses.
  for (const path of [`/accounts/${ids.account}`, `/journal/${ids.trade}`, `/strategies/${ids.strategy}`, "/accounts", "/journal", "/finances", "/reports", "/certificates", "/settings"]) {
    await open(ben, path);
    await expect(ben.locator("body"), path).not.toContainText(/Ana Live|ANAUSD|Ana Plan|Ana Cruz/);
    expect(await ben.content(), path).not.toMatch(/Ana Live|ANAUSD|Ana Plan|Ana Cruz/);
  }
  // The export holds the user's own records only.
  const text = async (page: Page) => (await page.request.get("/api/account/export")).text();
  expect(await text(ana)).toContain("ANAUSD");
  expect(await text(ben)).not.toMatch(/ANAUSD|Ana Live|Ana Plan/);

  // Ben sends Ana's own requests with his session: the same action, the same record ids.
  const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
  ana.on("request", (r) => r.headers()["next-action"] && sent.push({ url: r.url(), headers: r.headers(), body: r.postData() ?? "" }));
  const requestWith = async (...parts: string[]) => {
    await expect.poll(() => sent.some((r) => parts.every((p) => r.body.includes(p)))).toBe(true);
    return sent.find((r) => parts.every((p) => r.body.includes(p)))!;
  };
  const send = async (page: Page, r: (typeof sent)[number], body = r.body) =>
    (await page.request.post(r.url, { headers: { "next-action": r.headers["next-action"], "content-type": r.headers["content-type"], accept: "text/x-component", origin: new URL(r.url).origin }, data: body })).text();

  // A private file: its owner gets a short-lived address, the other user none, and no upload into it.
  await open(ana, "/settings");
  const view = await requestWith(ids.file);
  expect(await send(ana, view)).toContain("token=");
  expect(await send(ben, view)).not.toContain("token=");
  expect((await ben.request.post(`/api/files/${ids.file}`, { headers: { origin: new URL(ben.url()).origin, "x-tradeaxis-upload": "1" }, data: makePng(6, 64, 64) })).status()).toBeGreaterThanOrEqual(400);

  // A write into Ana's journal.
  await open(ana, `/journal/${ids.trade}`);
  await ana.getByPlaceholder("What was your setup and trade rationale?").fill("a private note");
  await ana.getByRole("button", { name: "Save journal" }).click();
  await expect.poll(async () => Number((await one("SELECT count(*) AS n FROM app.journal_entries WHERE trade_id = $1", [ids.trade])).n)).toBe(1);
  const save = await requestWith(ids.trade, "a private note");
  const before = await one("SELECT to_jsonb(j)::text AS row FROM app.journal_entries j WHERE trade_id = $1", [ids.trade]);
  expect(await send(ben, save, save.body.replace("a private note", "changed by Ben"))).not.toContain('"ok":true');
  expect(await one("SELECT to_jsonb(j)::text AS row FROM app.journal_entries j WHERE trade_id = $1", [ids.trade])).toEqual(before);
  // The same request works for Ana, so it was the user that was refused.
  expect(await send(ana, save)).toContain('"ok":');
});

test("sessions are listed and end at once, and the password changes only with the old one", async ({ browser }) => {
  const other = await browser.newContext();
  contexts.push(other);
  const elsewhere = await other.newPage();
  await signIn(elsewhere, ANA.email, ANA.password);
  await overview(elsewhere);
  await open(ana, "/settings?tab=security");
  await expect(ana.getByTestId("session")).toHaveCount(2);
  await shots(ana, "7-security");
  await ana.getByRole("button", { name: /^End the session on/ }).click();
  await expect(ana.getByTestId("session")).toHaveCount(1);
  await elsewhere.goto("/journal");
  await expect(elsewhere).toHaveURL("/login?notice=ended");

  const change = async (current: string, password: string) => {
    await ana.getByLabel("Current password").fill(current);
    await ana.getByLabel("New password", { exact: true }).fill(password);
    await ana.getByLabel("Repeat new password").fill(password);
    await ana.getByRole("button", { name: "Change password" }).click();
  };
  await change("not the password 1", NEXT);
  await expect(ana.getByRole("alert").filter({ hasText: "current password is incorrect" })).toBeVisible();
  await change(ANA.password, NEXT);
  await expect(ana).toHaveURL("/login?notice=password");
  await signIn(ana, ANA.email, ANA.password);
  await expect(ana.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
  await signIn(ana, ANA.email, NEXT);
  await overview(ana);
  ANA.password = NEXT;
});

test("a forgotten password is reset through the button behind the link", async ({ browser }) => {
  const before = (await inbox(ANA.email)).length;
  const context = await browser.newContext();
  contexts.push(context);
  const page = await context.newPage();
  await open(page, "/forgot-password");
  await page.getByLabel("Email address").fill(ANA.email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  const { link, subject } = await mailTo(ANA.email, before);
  expect(subject).toBe("Reset your TradeAxis password");
  // Works in the browser that opens the mail, and only once.
  await open(ben, "/journal");
  await open(page, link);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL("/reset-password");
  await page.getByLabel("New password", { exact: true }).fill("golden thunder 78 moss");
  await page.getByLabel("Repeat new password").fill("golden thunder 78 moss");
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page).toHaveURL("/login?notice=password");
  ANA.password = "golden thunder 78 moss";
  // Every session ended, Ana's open one included; Ben's did not.
  await ana.goto("/journal");
  await expect(ana).toHaveURL(/\/login/);
  await ben.goto("/journal");
  await expect(ben).toHaveURL("/journal");
});

test("a sign-in link works only in the browser that asked for it", async ({ browser }) => {
  test.setTimeout(150_000);
  await ana.waitForTimeout(61_000);
  const before = (await inbox(ANA.email)).length;
  await open(ana, "/login/code");
  await ana.getByLabel("Email address").fill(ANA.email);
  await ana.getByRole("button", { name: "Send message" }).click();
  const { link } = await mailTo(ANA.email, before);
  const stranger = await browser.newContext();
  contexts.push(stranger);
  const page = await stranger.newPage();
  await open(page, link);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/login?notice=browser");
  await open(ana, link);
  await ana.getByRole("button", { name: "Sign in", exact: true }).click();
  await overview(ana);
});

test("deleting an account needs the password and the phrase, and removes everything of that user only", async () => {
  await open(ana, "/settings?tab=privacy");
  await shots(ana, "8-privacy");
  const start = async (password: string) => {
    await ana.getByRole("button", { name: "Delete my account" }).first().click();
    const dialog = ana.getByRole("alertdialog");
    await dialog.getByLabel("Your password").fill(password);
    await expect(dialog.getByRole("button", { name: "Delete my account" })).toBeDisabled();
    await dialog.getByLabel("Enter this text exactly to confirm").fill("DELETE MY ACCOUNT");
    return dialog;
  };
  const refused = await start("not the password 1");
  await refused.getByRole("button", { name: "Delete my account" }).click();
  await expect(refused.getByRole("alert")).toContainText("Nothing was deleted");
  await shot(ana, "9-delete-refused");
  await refused.getByRole("button", { name: "Cancel" }).click();
  await expect(refused).toHaveCount(0);
  const dialog = await start(ANA.password);
  await dialog.getByRole("button", { name: "Delete my account" }).click();
  await expect(ana).toHaveURL("/login?notice=deleted", { timeout: 60_000 });

  const { n } = await one("SELECT (SELECT count(*) FROM app.user_profiles WHERE id = $1) + (SELECT count(*) FROM auth.users WHERE id = $1) + (SELECT count(*) FROM app.workspaces WHERE id = $2) + (SELECT count(*) FROM app.trades WHERE workspace_id = $2) + (SELECT count(*) FROM app.files WHERE workspace_id = $2) AS n", [ids.user, ids.workspace]);
  expect(Number(n)).toBe(0);
  if ((await one("SELECT to_regclass('storage.objects') IS NOT NULL AS there")).there) expect(Number((await one("SELECT count(*) AS n FROM storage.objects WHERE name LIKE $1", [`${ids.workspace}/%`])).n)).toBe(0);
  await signIn(ana, ANA.email, ANA.password);
  await expect(ana.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
  await open(ben, "/");
  await overview(ben);
});
