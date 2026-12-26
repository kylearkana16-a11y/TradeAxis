import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { open } from "../e2e/hydrated";

const EMAIL = "owner@example.com";
const MAIL = "http://127.0.0.1:54324";
const API = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const FIRST = "first long password 1";
const SECOND = "second long password 2";
const ROUTES = [
  "/", "/accounts", "/accounts/acg", "/accounts/connections", "/analytics", "/calendar", "/calendar/2026-12-01", "/calendar/month/2026-12",
  "/certificates", "/finances", "/imports", "/journal", "/journal/1", "/prop-firms", "/reports", "/settings", "/strategies", "/strategies/snr",
  "/reset-password", "/unknown",
];

test.describe.configure({ mode: "serial" });

let context: BrowserContext;
let page: Page;
test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
});
test.afterAll(() => context.close());

interface Mail {
  Subject: string;
  HTML: string;
}
const inbox = async (): Promise<{ ID: string }[]> => (await (await fetch(`${MAIL}/api/v1/messages`)).json()).messages;
const link = (mail: Mail) => mail.HTML.match(/href="([^"]+)"/)![1].replaceAll("&amp;", "&");

/** The message that the action causes. */
async function mailAfter(action: () => Promise<unknown>): Promise<Mail> {
  const before = (await inbox()).length;
  await action();
  await expect.poll(async () => (await inbox()).length, { timeout: 15_000 }).toBe(before + 1);
  return (await fetch(`${MAIL}/api/v1/message/${(await inbox())[0].ID}`)).json();
}

async function askForLink() {
  await open(page, "/forgot-password");
  await page.getByLabel("Email address").fill(EMAIL);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("If this address has an account")).toBeVisible();
}

async function choose(password: string, repeated = password, on = page) {
  await on.getByLabel("New password", { exact: true }).fill(password);
  await on.getByLabel("Repeat new password").fill(repeated);
  await on.getByRole("button", { name: "Save password" }).click();
}

async function signIn(on: Page, password: string, email = EMAIL) {
  await open(on, "/login");
  await on.getByLabel("Email address").fill(email);
  await on.getByLabel("Password", { exact: true }).fill(password);
  await on.getByRole("button", { name: "Sign in" }).click();
}
const overview = (on: Page) => expect(on.getByRole("heading", { level: 1 })).toHaveText("Overview");

/** Supabase accepts one message per address and minute. */
const cooldown = () => new Promise((done) => setTimeout(done, 61_000));

test("registration is closed in Supabase itself", async () => {
  const post = (path: string, body: object) =>
    fetch(`${API}/auth/v1/${path}`, { method: "POST", headers: { apikey: KEY, "content-type": "application/json" }, body: JSON.stringify(body) });
  const before = (await inbox()).length;
  for (const [path, body] of [
    ["signup", { email: "intruder@example.com", password: FIRST }],
    ["signup", {}],
    ["otp", { email: "intruder@example.com", create_user: true }],
  ] as const) expect((await post(path, body)).status, path).toBeGreaterThanOrEqual(400);
  expect((await inbox()).length).toBe(before);
});

test("every private address leads a visitor to the sign-in page", async ({ request }) => {
  for (const path of ROUTES) {
    for (const headers of [{}, { rsc: "1" }, { rsc: "1", "next-router-prefetch": "1" }] as Record<string, string>[]) {
      const response = await request.get(path, { headers, maxRedirects: 0 });
      expect(response.status(), path).toBe(307);
      expect(new URL(response.headers().location, "http://localhost:3000").pathname, path).toBe("/login");
    }
  }
  const forged = { cookie: "sb-127-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJhLmIuYyJ9" };
  expect((await request.get("/", { headers: forged, maxRedirects: 0 })).status()).toBe(307);
});

test("another name of this computer leads to the address of the emailed links", async ({ request }) => {
  const response = await request.get("http://127.0.0.1:3000/forgot-password", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toBe("http://localhost:3000/forgot-password");
});

test("a wrong password and an unknown address get the same answers", async () => {
  await signIn(page, "wrong password 123");
  await expect(page.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveValue(EMAIL);
  await signIn(page, "wrong password 123", "nobody@example.com");
  await expect(page.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();

  const before = (await inbox()).length;
  await open(page, "/forgot-password");
  await page.getByLabel("Email address").fill("nobody@example.com");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("If this address has an account")).toBeVisible();
  expect((await inbox()).length).toBe(before);
});

test("the first recovery link confirms the address and sets the password", async ({ browser }) => {
  const mail = await mailAfter(askForLink);
  expect(mail.Subject).toBe("Reset your TradeAxis password");
  await expect(page.getByRole("button", { name: /Send again in/ })).toBeDisabled();
  const target = new URL(link(mail));
  expect(target.origin + target.pathname).toBe("http://localhost:3000/auth/recovery");
  // The link of Supabase's own email text, which the official project sends until the branded one is in place.
  const plain = `${API}/auth/v1/verify?${new URLSearchParams({
    token: target.searchParams.get("token_hash")!,
    type: "recovery",
    redirect_to: "http://localhost:3000/auth/recovery",
  })}`;

  // Supabase refuses a second message within a minute. The first link must survive that.
  const sentMail = (await inbox()).length;
  await askForLink();
  expect((await inbox()).length).toBe(sentMail);

  await page.goto(plain);
  await expect(page).toHaveURL("/reset-password");
  await choose("short");
  await expect(page.getByRole("alert").filter({ hasText: "at least 12" })).toBeVisible();
  await choose(FIRST, SECOND);
  await expect(page.getByRole("alert").filter({ hasText: "do not match" })).toBeVisible();
  const notice = await mailAfter(async () => {
    await choose(FIRST);
    await expect(page).toHaveURL("/login?notice=password");
  });
  expect(notice.Subject).toBe("Your TradeAxis password was changed");

  // Changing the password ended the recovery session, and the link is used up.
  await page.goto("/reset-password");
  await expect(page).toHaveURL("/login");
  // P2K.5: opening a link only shows a button, so a mail scanner uses nothing up; the button does the rest.
  await open(page, link(mail));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/forgot-password\?notice=link/);
  await expect(page.getByText("already used")).toBeVisible();

  // The code of Supabase's own link is worthless without the browser that asked for it.
  const other = await browser.newPage();
  await other.goto("/auth/recovery?code=6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11");
  await expect(other).toHaveURL(/\/forgot-password\?notice=browser/);
  await expect(other.getByText("different browser")).toBeVisible();
  await other.close();
});

test("the owner signs in to an empty workspace on the current day", async () => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await signIn(page, FIRST);
  await overview(page);
  await expect(page.getByText("DEMO DATA")).toHaveCount(0);
  const cookies = (await context.cookies()).filter((c) => c.name.startsWith("sb-"));
  expect(cookies.length).toBeGreaterThan(0);
  expect(cookies.every((c) => c.httpOnly && c.sameSite === "Lax")).toBe(true);

  for (const path of ROUTES.filter((p) => p !== "/reset-password")) {
    const response = await page.goto(path);
    expect(response!.headers()["cache-control"], path).toMatch(/no-store/);
    await expect(page.locator("html[data-workspace]"), path).toHaveCount(1);
    await expect(page.locator("body"), path).not.toContainText(/Alpha Pro|87041026|Example Broker/);
  }
  await open(page, "/calendar");
  const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "Asia/Manila" }).format(new Date());
  await expect(page.getByText(month).first()).toBeVisible();
  expect(problems).toEqual([]);
  // A password session is not enough to choose a new password.
  await page.goto("/reset-password");
  await expect(page).toHaveURL("/forgot-password");
});

test("a private page runs only its own scripts, and answers no other site", async ({ browser, request }) => {
  const own = await browser.newContext({ storageState: await context.storageState() });
  const tab = await own.newPage();
  const nonces = new Set<string>();
  for (const path of ["/", "/accounts", "/imports", "/settings"]) {
    const headers = (await tab.goto(path))!.headers();
    nonces.add(/script-src 'nonce-([^']+)' 'strict-dynamic';/.exec(headers["content-security-policy"])![1]);
    expect(headers["cache-control"], path).toMatch(/private.*no-store|no-store.*private/);
  }
  expect(nonces.size).toBe(4);
  await expect(tab.locator("html[data-workspace]")).toHaveCount(1);
  // Injected markup, first as part of the server's own answer, then added to the open page. (A script that running code creates is allowed by
  // `strict-dynamic`: whoever can do that runs code already.)
  const hit = "window.injected='yes'";
  const ran = () => tab.evaluate(() => (window as { injected?: string }).injected ?? "no");
  await tab.route("**/settings", async (route) => {
    const answer = await route.fetch();
    const bad = `<script>${hit}</script><script nonce="guessed">${hit}</script><script src="https://attacker.example/x.js"></script><img src="x:" onerror="${hit}">`;
    await route.fulfill({ response: answer, body: (await answer.text()).replace("</body>", `${bad}</body>`) });
  });
  const refused: string[] = [];
  tab.on("console", (m) => /Content Security Policy/i.test(m.text()) && refused.push(m.text()));
  await tab.goto("/settings");
  await expect.poll(() => refused.length).toBeGreaterThanOrEqual(4);
  expect(await ran()).toBe("no");
  await tab.unroute("**/settings");
  await tab.goto("/");
  refused.length = 0;
  await tab.evaluate((code) => {
    document.body.insertAdjacentHTML("beforeend", `<img src="x:" onerror="${code}"><iframe src="https://attacker.example"></iframe><base href="https://attacker.example/"><a id="bad" href="javascript:${code}">x</a>`);
    document.getElementById("bad")!.click();
  }, hit);
  await expect.poll(() => refused.length).toBeGreaterThanOrEqual(4);
  expect(await ran()).toBe("no");
  expect(await tab.evaluate(() => document.baseURI)).toContain("http://localhost:3000/");

  // The signed-in browser's cookies, sent by a page of another site.
  const from = (origin: string, site: string) => ({ headers: { origin, "sec-fetch-site": site, "x-tradeaxis-import": "1", "x-tradeaxis-upload": "1" }, data: "x", maxRedirects: 0 });
  for (const path of ["/", "/settings", "/api/imports/confirm", "/api/files/6d1f3c1e-7f0a-4a55-9b57-0d6b3f0c1a11"]) {
    expect((await tab.request.post(path, from("https://attacker.example", "cross-site"))).status(), path).toBe(403);
    expect((await tab.request.post(path, from("http://localhost:3000", "same-site"))).status(), path).toBe(403);
  }
  expect((await tab.request.get("/api/live", { headers: { "sec-fetch-site": "cross-site" } })).status()).toBe(403);
  // From our own page the damaged file itself is refused; without a session nothing is read.
  expect((await tab.request.post("/api/imports/preview", from("http://localhost:3000", "same-origin"))).status()).toBe(422);
  const visitor = await request.post("/api/imports/preview", from("http://localhost:3000", "same-origin"));
  expect(visitor.status()).toBe(307);
  expect(new URL(visitor.headers().location, "http://localhost:3000").pathname).toBe("/login");
  await own.close();
});

test("the session lasts across reloads and tabs, and nothing private is kept in the browser", async () => {
  await open(page, "/settings");
  await expect(page.getByLabel("Email address")).toHaveValue(EMAIL);
  // P2K.5: the profile is saved on the server, never in the browser.
  await page.getByLabel("First name").fill("Ana");
  await page.getByLabel("Last name").fill("Cruz");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toMatch(/Ana Cruz|owner@example|preview\./);

  const tab = await context.newPage();
  await open(tab, "/");
  await overview(tab);
  await expect(tab.locator("#sidebar")).toContainText("Ana Cruz");
  await tab.close();
});

test("signing out closes the workspace, also for the back button", async () => {
  await open(page, "/journal");
  await page.getByRole("button", { name: "Trader account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  expect((await context.cookies()).filter((c) => c.name.startsWith("sb-") && c.value)).toEqual([]);
  await page.goBack();
  await expect(page).toHaveURL("/login");
  await expect(page.locator("#sidebar")).toHaveCount(0);
});

test("an expired session cannot open a page from inside the app", async () => {
  await signIn(page, FIRST);
  await overview(page);
  await context.clearCookies();
  await page.locator("#sidebar").getByRole("link", { name: "Settings" }).or(page.getByRole("link", { name: "Reports" })).first().click();
  // The app itself reaches the sign-in page and loads it anew, which drops the records in memory. A reload before that has finished collides with it.
  await expect(page.locator("html[data-hydrated]:not([data-workspace])")).toBeAttached();
  await expect(page).toHaveURL("/login");
  await page.reload();
  await expect(page).toHaveURL("/login");
  await expect(page.locator("#sidebar")).toHaveCount(0);
});

test("signs in with an emailed code, which works once", async () => {
  test.setTimeout(120_000);
  await cooldown();
  const mail = await mailAfter(async () => {
    await open(page, "/login/code");
    await page.getByLabel("Email address").fill(EMAIL);
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByLabel("Verification code")).toBeVisible();
  });
  expect(mail.Subject).toBe("Your TradeAxis sign-in code");
  const code = mail.HTML.match(/>(\d{6})</)![1];

  await page.getByLabel("Verification code").fill(code === "000000" ? "000001" : "000000");
  await page.getByRole("button", { name: "Verify code" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "incorrect or has expired" })).toBeVisible();

  await page.getByLabel("Verification code").fill("");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate((text) => navigator.clipboard.writeText(text), `${code.slice(0, 3)} ${code.slice(3)}`);
  await page.getByLabel("Verification code").press("ControlOrMeta+v");
  await expect(page.getByLabel("Verification code")).toHaveValue(code);
  await page.getByRole("button", { name: "Verify code" }).click();
  await overview(page);

  const again = await fetch(`${API}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: KEY, "content-type": "application/json" },
    body: JSON.stringify({ type: "email", email: EMAIL, token: code }),
  });
  expect(again.status).toBeGreaterThanOrEqual(400);
});

test("a new password ends every other session", async ({ browser }) => {
  test.setTimeout(120_000);
  await cooldown();
  const other = await browser.newContext();
  const elsewhere = await other.newPage();
  await signIn(elsewhere, FIRST);
  await overview(elsewhere);

  // The mail opens in a browser that never asked for it.
  const mail = await mailAfter(askForLink);
  const third = await browser.newContext();
  const mailbox = await third.newPage();
  await open(mailbox, link(mail));
  await mailbox.getByRole("button", { name: "Continue" }).click();
  await expect(mailbox).toHaveURL("/reset-password");
  await choose(SECOND, SECOND, mailbox);
  await expect(mailbox).toHaveURL("/login?notice=password");

  const refresh = (await other.cookies()).filter((c) => c.name.startsWith("sb-")).sort((a, b) => a.name.localeCompare(b.name)).map((c) => c.value).join("");
  const session = JSON.parse(Buffer.from(refresh.replace("base64-", ""), "base64url").toString());
  const renewed = await fetch(`${API}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: KEY, "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  expect(renewed.status).toBeGreaterThanOrEqual(400);
  await other.close();

  await signIn(mailbox, FIRST);
  await expect(mailbox.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
  await signIn(mailbox, SECOND);
  await overview(mailbox);
  await third.close();
});
