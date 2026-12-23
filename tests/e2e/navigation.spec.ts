import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

const skeleton = (page: Page) => page.locator("[data-nav-skeleton] > div");
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const crumb = (page: Page) => page.locator(".breadcrumb");
const row = (page: Page, name: string) => page.getByRole("row", { name: `Open ${name}`, exact: true });
const sideLink = (page: Page, name: string) => page.locator("#sidebar").getByRole("link", { name, exact: true });

/** Page data requests, and a gate that keeps the server's answers back until it is opened. */
async function server(page: Page) {
  const asked: string[] = [];
  let release = () => {};
  let gate = Promise.resolve();
  await page.route((url) => url.searchParams.has("_rsc"), async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    await gate;
    await route.continue().catch(() => {});
  });
  return {
    asked,
    hold: () => void (gate = new Promise((resolve) => (release = resolve))),
    release: () => release(),
    /** Waits for the sidebar's pages and the detail routes: the shell asks for them two seconds after loading, twice each, one after the other. */
    settled: async () => {
      await expect.poll(() => asked.filter((path) => path.startsWith("/calendar/month/")).length).toBeGreaterThan(1);
      for (let seen = -1; seen !== asked.length; ) {
        seen = asked.length;
        await page.waitForTimeout(400);
      }
      asked.length = 0;
    },
  };
}

test("a slow account page shows its skeleton at once and never the figures of the page before", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/accounts");
  await rsc.settled();
  await page.locator("#sidebar").evaluate((el) => el.setAttribute("data-kept", "yes"));
  rsc.hold();
  await row(page, "Alpha Pro 50K").click();
  await expect(skeleton(page)).toBeVisible();
  await expect(skeleton(page).getByRole("status")).toHaveText("Loading account");
  await expect(skeleton(page)).not.toContainText(/[\d$%]/);
  await expect(crumb(page)).toHaveText("Accounts / Alpha Pro 50K");
  // The list is still there underneath, out of sight and out of reach.
  await expect(page.locator("main > div[inert]")).toHaveCSS("visibility", "hidden");
  await expect(page.locator("main > div:not([inert]) h1")).toHaveCount(0);
  await expect(page).toHaveURL("/accounts");
  rsc.release();
  await expect(h1(page)).toHaveText("Alpha Pro 50K");
  await expect(skeleton(page)).toHaveCount(0);
  await expect(page.locator("main > div")).toHaveCSS("visibility", "visible");
  await expect(page.locator(".account-summary .metric-val").last()).toHaveText("+$868.68");
  await expect(page.locator("#sidebar")).toHaveAttribute("data-kept", "yes");
});

test("a slow strategy page keeps the account it was opened from", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/accounts/acg");
  await rsc.settled();
  rsc.hold();
  await page.getByRole("row", { name: "Open SNR" }).click();
  await expect(skeleton(page).getByRole("status")).toHaveText("Loading strategy");
  await expect(crumb(page)).toHaveText("Strategies / SNR");
  rsc.release();
  await expect(h1(page)).toHaveText("SNR");
  await expect(skeleton(page)).toHaveCount(0);
  await expect(page).toHaveURL("/strategies/snr?account=acg");
  await expect(page.getByLabel("Strategy specific account")).toHaveValue("acg");
});

test("resting on a row prefetches that page only, and its click needs no server", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/journal");
  await rsc.settled();
  // A pointer that crosses the table asks for nothing. All moves run in one task, so no pause can look like a rest.
  const rows = page.locator("main tr.account-row");
  await rows.evaluateAll((all) => {
    for (const el of all) for (const type of ["pointerover", "pointerout"]) el.dispatchEvent(new PointerEvent(type, { bubbles: true, relatedTarget: document.body }));
  });
  await page.waitForTimeout(300);
  expect(rsc.asked).toEqual([]);

  const id = (await rows.nth(1).locator(".subcell").first().textContent())!;
  await rows.nth(1).hover();
  await expect.poll(() => rsc.asked).toContain(`/journal/${id}`);
  await page.waitForTimeout(400);
  expect(new Set(rsc.asked)).toEqual(new Set([`/journal/${id}`]));

  // Coming back to the same row does not ask again.
  rsc.asked.length = 0;
  await h1(page).hover();
  await rows.nth(1).hover();
  await page.waitForTimeout(300);
  expect(rsc.asked).toEqual([]);

  rsc.hold();
  await rows.nth(1).click();
  await expect(h1(page)).toContainText(id);
  await expect(skeleton(page)).toHaveCount(0);
  rsc.release();
});

test("the keyboard focus prefetches as the pointer does", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/strategies");
  await rsc.settled();
  await page.getByRole("button", { name: "Overview of SNR" }).focus();
  await expect.poll(() => rsc.asked).toContain("/strategies/snr");
  await page.waitForTimeout(300);
  expect(new Set(rsc.asked)).toEqual(new Set(["/strategies/snr"]));
});

test("a page prefetched before a record changed opens with the new figures", async ({ page }) => {
  await open(page, "/calendar");
  const day = page.getByRole("button", { name: /^View 2026-12-01 / });
  const prefetched = page.waitForResponse((r) => new URL(r.url()).pathname === "/calendar/2026-12-01" && !r.request().headers()["next-router-segment-prefetch"]);
  await day.hover();
  await prefetched;
  await day.click();
  const net = page.locator(".metric-val").first();
  await expect(net).toHaveText("+$341.67");
  await page.getByRole("button", { name: "Open journal for T-1001" }).click();
  const before = Number(await page.getByLabel("Net realized P&L (USD)").inputValue());
  await page.getByLabel("Net realized P&L (USD)").fill(String(before + 100));
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Net result correction saved.")).toBeVisible();
  await page.goBack();
  await expect(net).toHaveText("+$441.67");
  await page.getByRole("link", { name: "Back to calendar" }).click();
  await expect(day).toHaveAccessibleName(/\+\$441\.67/);
  await day.click();
  await expect(net).toHaveText("+$441.67");
});

test("quick clicks open one page, and the last choice wins", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/accounts");
  await rsc.settled();
  const entries = await page.evaluate(() => history.length);
  rsc.hold();
  await row(page, "Alpha Pro 50K").dblclick();
  await expect(crumb(page)).toHaveText("Accounts / Alpha Pro 50K");
  // The sidebar stays in reach while the page opens.
  await sideLink(page, "Strategies").click();
  await expect(crumb(page)).toHaveText("Strategies");
  rsc.release();
  await expect(h1(page)).toHaveText("Strategies");
  await expect(skeleton(page)).toHaveCount(0);
  await expect(page).toHaveURL("/strategies");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL("/strategies");
  expect(await page.evaluate(() => history.length)).toBe(entries + 1);
  // A double click on a page that does open adds one step to the history, not two.
  await page.getByRole("button", { name: "Overview of SNR" }).dblclick();
  await expect(h1(page)).toHaveText("SNR");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => history.length)).toBe(entries + 2);
});

test("choosing the current page calls off the one that is opening", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/accounts");
  await rsc.settled();
  rsc.hold();
  await row(page, "Alpha Pro 50K").click();
  await expect(skeleton(page)).toBeVisible();
  await sideLink(page, "Accounts").click();
  rsc.release();
  await expect(skeleton(page)).toHaveCount(0);
  await expect(h1(page)).toHaveText("Accounts");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL("/accounts");
});

test("Back and Forward return the right page and the reading position after a slow opening", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/journal");
  await rsc.settled();
  const target = page.locator("main tr.account-row").nth(15);
  await target.scrollIntoViewIfNeeded();
  const id = (await target.locator(".subcell").first().textContent())!;
  const position = await page.evaluate(() => window.scrollY);
  expect(position).toBeGreaterThan(200);
  rsc.hold();
  await target.click();
  await expect(skeleton(page)).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(position);
  rsc.release();
  await expect(h1(page)).toContainText(id);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.goBack();
  await expect(h1(page)).toHaveText("Trade journal");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(position);
  await page.goForward();
  await expect(h1(page)).toContainText(id);
  await expect(skeleton(page)).toHaveCount(0);
});

test("Back while a page is opening leaves no skeleton behind", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/");
  await sideLink(page, "Accounts").click();
  await expect(h1(page)).toHaveText("Accounts");
  await rsc.settled();
  rsc.hold();
  await row(page, "Alpha Pro 50K").click();
  await expect(skeleton(page)).toBeVisible();
  await page.goBack();
  await expect(h1(page)).toHaveText("Overview");
  rsc.release();
  await expect(skeleton(page)).toHaveCount(0);
  await expect(crumb(page)).toHaveText("Overview");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL("/");
  // The monthly chart draws itself again.
  await expect(page.getByTestId("monthly-analytics").locator(".recharts-bar-rectangle path").first()).toBeAttached();
});

test("days and months change without the server, and quick clicks add up", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/calendar/2026-12-01?scope=acg");
  await rsc.settled();
  rsc.hold();
  const twice = (name: string) => page.getByRole("button", { name, exact: true }).evaluate((el) => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  await twice("Next date");
  await expect(h1(page)).toHaveText(/December 3, 2026/);
  await expect(crumb(page)).toHaveText("Calendar / 2026-12-03");
  await expect(page).toHaveURL("/calendar/2026-12-03?scope=acg");
  rsc.release();
  await page.reload();
  await expect(h1(page)).toHaveText(/December 3, 2026/);
  await open(page, "/calendar/month/2026-12?scope=acg");
  await twice("Previous month");
  await expect(h1(page)).toHaveText("October 2026");
  await expect(page).toHaveURL("/calendar/month/2026-10?scope=acg");
});

test("on a phone the skeleton fits, stands still on request and keeps the header", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await context.newPage();
  const rsc = await server(page);
  await open(page, "/calendar");
  await rsc.settled();
  rsc.hold();
  await page.getByRole("button", { name: /^View 2026-12-01 / }).tap();
  await expect(skeleton(page)).toBeInViewport();
  await expect(page.locator(".topbar")).toBeInViewport();
  const block = skeleton(page).locator("[data-slot=skeleton]").first();
  await expect(block).toHaveCSS("animation-name", "none");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  rsc.release();
  await expect(h1(page)).toHaveText(/December 1, 2026/);
  await expect(skeleton(page)).toHaveCount(0);
  // The menu closes at once.
  await page.getByRole("button", { name: "Open navigation" }).tap();
  await sideLink(page, "Accounts").tap();
  await expect(page.locator("#sidebar")).not.toHaveClass(/open/);
  await expect(h1(page)).toHaveText("Accounts");
  await context.close();
});

test("the shell prepares each detail route once and asks for no record page", async ({ page }) => {
  const rsc = await server(page);
  await open(page, "/");
  await expect.poll(() => rsc.asked.filter((path) => path.startsWith("/calendar/month/")).length).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  const detail = () => rsc.asked.filter((path) => path.split("/").length > 2);
  expect(new Set(detail())).toEqual(new Set(["/accounts/any", "/strategies/any", "/journal/any", "/calendar/2026-12-19", "/calendar/month/2026-12"]));
  expect(detail().length).toBeLessThanOrEqual(10);
  // Moving through the app does not repeat it.
  rsc.asked.length = 0;
  await sideLink(page, "Journal").click();
  await expect(h1(page)).toHaveText("Trade journal");
  await sideLink(page, "Accounts").click();
  await expect(h1(page)).toHaveText("Accounts");
  await page.waitForTimeout(2500);
  // Accounts shows a plain link to Account Connections, which Next.js prefetches by itself.
  expect(detail().filter((path) => path !== "/accounts/connections")).toEqual([]);
});
