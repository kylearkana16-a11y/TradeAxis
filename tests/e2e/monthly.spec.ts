import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const card = (page: Page) => page.getByTestId("monthly-analytics");
/** Every started month with its value, e.g. "Dec 2026: +$500.00". */
const month = (page: Page, name: string) => card(page).getByLabel("Month", { exact: true }).locator("option", { hasText: new RegExp(`^${name.slice(0, 3)} 2026`) });
const metrics = (page: Page) => page.locator("main .metric-val");
const surface = (page: Page) => card(page).locator("svg.recharts-surface");
/** The middle of December's column, inside the drawing surface. */
const december = async (page: Page) => {
  const [svg, grid] = [(await surface(page).boundingBox())!, (await card(page).locator(".recharts-cartesian-grid").boundingBox())!];
  return { x: grid.x - svg.x + (grid.width * 11.5) / 12, y: svg.height / 2 };
};
const clickDecember = async (page: Page) => surface(page).click({ position: await december(page) });

test("Monthly Analytics closes the Overview and matches its cards", async ({ page }) => {
  await open(page, "/");
  const [monthly, calendar] = [await card(page).boundingBox(), await page.locator(".calendar-summary").boundingBox()];
  expect(monthly!.y).toBeGreaterThan(calendar!.y + calendar!.height);
  await expect(month(page, "December")).toHaveText("Dec 2026: +$3,279.78");
  await expect(month(page, "November")).toHaveText("Nov 2026: +$500.00");
  // A month without trades has no value. It is not zero.
  await expect(month(page, "March")).toHaveText("Mar 2026: no value");
  await expect(card(page).locator(".recharts-bar-rectangle path")).toHaveCount(2);
  // The axis names every month, and no second set of month buttons repeats them.
  await expect(card(page).locator(".recharts-xAxis-tick-labels text")).toHaveCount(12);
  await expect(card(page).getByRole("button")).toHaveText([/^Open month/]);
  // That button and the month list are for keyboards and screen readers: unseen until they have the focus.
  const list = card(page).getByLabel("Month", { exact: true });
  const height = () => list.locator("xpath=ancestor::div[contains(@class,'sr-only')]").evaluate((el) => el.getBoundingClientRect().height);
  expect(await height()).toBeLessThanOrEqual(1);
  await list.focus();
  expect(await height()).toBeGreaterThan(30);
  await list.blur();
  await expect(card(page)).not.toContainText("Closed trades by closing month");
  await expect(card(page)).not.toContainText("Select a month");

  for (const [metric, text] of [["count", "42"], ["winRate", "50.0%"], ["expenses", "$875.00"], ["cash", "+$1,474.00"], ["retention", "73.3%"], ["margin", "65.5%"]]) {
    await card(page).getByLabel("Monthly metric").selectOption(metric);
    await expect(month(page, "December"), metric).toHaveText(`Dec 2026: ${text}`);
  }
  await card(page).getByLabel("Monthly metric").selectOption("gain");
  await expect(month(page, "December")).toHaveText("Dec 2026: +2.65%");
  await page.getByLabel("Overview account").selectOption("acg");
  await expect(month(page, "December")).toHaveText("Dec 2026: +1.73%");
});

const bars = (page: Page) => card(page).locator(".recharts-bar-rectangle path");

test("the chart draws itself: on load, after navigation, scrolling, resizing and every choice", async ({ page }) => {
  await open(page, "/");
  await expect(bars(page)).toHaveCount(2, { timeout: 2000 });
  for (let i = 0; i < 3; i++) {
    await page.locator("#sidebar").getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveURL("/accounts");
    await page.locator("#sidebar").getByRole("link", { name: "Overview", exact: true }).click();
    await expect(bars(page), `visit ${i}`).toHaveCount(2, { timeout: 2000 });
  }
  await card(page).scrollIntoViewIfNeeded();
  await expect(surface(page)).toBeInViewport();
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => Math.round((await surface(page).boundingBox())!.width - (await card(page).locator("[data-slot=chart]").boundingBox())!.width), String(width)).toBe(0);
    await expect(bars(page)).toHaveCount(2);
  }
  const box = (await bars(page).last().boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(48);
  for (const type of ["prop", "live", "all"]) {
    await page.getByLabel("Finance type").selectOption(type);
    await expect(bars(page).first(), type).toBeVisible();
  }
  for (const [path, count] of [["/accounts/acg", 2], ["/accounts/personal", 1], ["/strategies/snr", 2]] as const) {
    await open(page, path);
    await expect(bars(page), path).toHaveCount(count, { timeout: 2000 });
  }
  // SNR lost money in November: that bar hangs from the zero line, below December's.
  const [november, december] = [(await bars(page).first().boundingBox())!, (await bars(page).last().boundingBox())!];
  expect(november.y).toBeGreaterThanOrEqual(december.y + december.height - 1);
});

for (const rate of [1, 4]) {
  test(`the chart is back after Finances, Accounts, Back and Forward, processor slowed ${rate}x`, async ({ page }) => {
    await open(page, "/");
    await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
    const link = (name: string) => page.locator("#sidebar").getByRole("link", { name, exact: true });
    const drawn = async (step: string) => {
      await expect(bars(page), step).toHaveCount(2);
      expect((await bars(page).last().boundingBox())!.height, step).toBeGreaterThan(20);
    };
    await drawn("load");
    for (const [name, path] of [["Finances", "/finances"], ["Accounts", "/accounts"]]) {
      await link(name).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await link("Overview").click();
      await drawn(`from ${name}`);
      await page.goBack();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await page.goForward();
      await drawn(`Forward from ${name}`);
      await page.goBack();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
      await page.goBack();
      await drawn(`Back from ${name}`);
    }
  });
}

test("a busy page does not hold the chart back", async ({ page }) => {
  await page.addInitScript(() => {
    // Changes the calendar display without a pause for four seconds, from the moment the page takes input.
    new MutationObserver((_, observer) => {
      if (!document.documentElement?.hasAttribute("data-hydrated")) return;
      observer.disconnect();
      const until = performance.now() + 4000;
      const next = new MessageChannel();
      let n = 0;
      next.port1.onmessage = () => {
        const select = document.querySelector<HTMLSelectElement>('select[aria-label="Calendar result display"]')!;
        select.value = n++ % 2 ? "usd" : "both";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        if (performance.now() < until) next.port2.postMessage(0);
        else document.documentElement.dataset.idle = "yes";
      };
      next.port2.postMessage(0);
    }).observe(document, { attributes: true, subtree: true, childList: true });
  });
  await open(page, "/");
  await bars(page).first().waitFor({ state: "attached", timeout: 3000 });
  expect(await page.evaluate(() => document.documentElement.dataset.idle)).toBeUndefined();
});

test("missing and coming months say so instead of reading zero", async ({ page }) => {
  await open(page, "/");
  await card(page).scrollIntoViewIfNeeded();
  const [svg, grid] = [(await surface(page).boundingBox())!, (await card(page).locator(".recharts-cartesian-grid").boundingBox())!];
  const tooltip = card(page).locator(".recharts-tooltip-wrapper");
  for (const [index, text] of [[2, "No value"], [10, "+$500.00"]] as const) {
    await page.mouse.move(grid.x + (grid.width * (index + 0.5)) / 12, svg.y + svg.height / 2);
    await expect(tooltip).toContainText(text);
  }
});

test("one mouse click opens a month, also where the main pointer is a touch screen", async ({ browser, baseURL }) => {
  for (const touch of [false, true]) {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    await open(page, "/");
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(touch);
    await page.getByLabel("Overview account").selectOption("acg");
    await clickDecember(page);
    await expect(page, `touch ${touch}`).toHaveURL(/\/calendar\/month\/2026-12\?scope=acg/);
    await context.close();
  }
});

test("a click still opens the month when the chart is redrawn before the button is released", async ({ page }) => {
  await open(page, "/");
  await surface(page).scrollIntoViewIfNeeded();
  const [box, at] = [(await surface(page).boundingBox())!, await december(page)];
  const bar = await card(page).locator(".recharts-bar-rectangle path").last().elementHandle();
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.mouse.down();
  await page.setViewportSize({ width: 1430, height: 900 });
  await expect.poll(() => bar!.evaluate((el) => el.isConnected)).toBe(false);
  await page.mouse.up();
  await expect(page).toHaveURL(/\/calendar\/month\/2026-12/);
});

test("a month opens its full context and returns", async ({ page }) => {
  await open(page, "/");
  await page.getByLabel("Overview account").selectOption("acg");
  await clickDecember(page);
  await expect(page).toHaveURL(/\/calendar\/month\/2026-12\?scope=acg/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("December 2026");
  await expect(page.locator(".breadcrumb")).toHaveText("Calendar / 2026-12");
  await expect(metrics(page).first()).toHaveText("+$868.68");
  await expect(page.locator(".calendar-summary")).toContainText("+$868.68");
  for (const name of ["Month statistics", "Streaks in this month", "Financial summary", "Strategy breakdown", "Instrument breakdown", "Session breakdown", "Closed trades"]) {
    await expect(page.getByRole("heading", { name, exact: true }), name).toBeVisible();
  }
  await expect(page.locator("main .account-row")).toHaveCount(12);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("November 2026");
  await expect(metrics(page).first()).toHaveText("+$220.00");
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL("/");
  // The month page has its own month; the shared calendar stays where it was.
  await expect(page.locator(".trading-calendar strong").first()).toHaveText("December 2026");
});

test("unknown months are reported and layouts do not overflow", async ({ page }) => {
  expect((await page.request.get("/calendar/month/2026-13")).status()).toBe(404);
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/calendar/month/2026-12"]) {
      await open(page, path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} ${width}`).toBe(width);
    }
  }
});

test("another year draws its own months, and an empty one says why", async ({ page }) => {
  await open(page, "/finances");
  await page.getByRole("button", { name: "+ Add financial record" }).click();
  await page.getByLabel("Record scope").selectOption("general");
  await page.getByLabel("Category", { exact: true }).selectOption("FX Replay");
  await page.getByLabel("Actual amount").fill("40");
  await page.getByLabel("Paid, received or due date").fill("2025-05-10");
  await page.getByRole("button", { name: "Save financial record" }).click();
  await expect(page.getByText("Financial record saved.")).toBeVisible();
  await page.locator("#sidebar").getByRole("link", { name: "Overview", exact: true }).click();
  await expect(bars(page)).toHaveCount(2);
  const year = card(page).getByLabel("Monthly analytics year");
  await year.selectOption("2025");
  await expect(card(page)).toContainText("No closed trades in this year.");
  await card(page).getByLabel("Monthly metric").selectOption("expenses");
  await expect(bars(page)).toHaveCount(1);
  // The month list moves to the latest month with a value, not to one of the year before.
  await expect(card(page).getByLabel("Month", { exact: true })).toHaveValue("2025-05");
  await year.selectOption("2026");
  await expect(card(page).getByLabel("Month", { exact: true })).toHaveValue("2026-12");
  await expect(bars(page).first()).toBeVisible();
});
