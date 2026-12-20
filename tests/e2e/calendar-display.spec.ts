import { expect, test, type Page } from "@playwright/test";
import { hydrated, open } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const day = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^View ${date} `) });
const display = (page: Page) => page.getByLabel("Calendar result display");
const summary = (page: Page) => page.locator(".calendar-summary");

async function saveRisk(page: Page, trade: string, rr: string, risk: string) {
  await open(page, `/journal/${trade}`);
  await page.getByLabel("Planned risk : reward").fill(rr);
  await page.getByLabel("Initial risk (USD)").fill(risk);
  await page.getByRole("button", { name: "Save risk" }).click();
}

test("trade risk is validated, saved and drives realized R", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:5", "0");
  await expect(page.getByRole("alert").filter({ hasText: "greater than zero" })).toBeVisible();
  await expect(page.locator(".metric-val").last()).toHaveText("N/A");
  await saveRisk(page, "T-1001", "1:5", "72");
  await expect(page.locator(".metric-val").last()).toHaveText("+2.5R");
  await page.reload();
  await hydrated(page);
  await expect(page.locator(".metric-val").last()).toHaveText("+2.5R");
  await expect(page.getByLabel("Planned risk : reward")).toHaveValue("1:5");
  await expect(page.getByLabel("Initial risk (USD)")).toHaveValue("72.00");
});

test("the display choice persists and applies to every trading calendar", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:2", "72");
  await expect(page.getByText("Trade risk saved.")).toBeVisible();

  await open(page, "/calendar");
  const first = day(page, "2026-12-01");
  await expect(first).toContainText("+$341.67");
  await expect(first).not.toContainText("R");
  await display(page).selectOption("both");
  await expect(first).toContainText("+$341.67");
  await expect(first).toContainText("+2.5R");
  await expect(first).toContainText("R: 1 of 3");
  await expect(day(page, "2026-12-02")).toContainText("N/A");
  await expect(summary(page)).toContainText("+2.5R");
  await expect(page.getByText("Realized R covers 1 of 42 trades this month.")).toBeVisible();

  await page.reload();
  await hydrated(page);
  await expect(display(page)).toHaveValue("both");
  await display(page).selectOption("r");
  await expect(first).not.toContainText("$");
  for (const path of ["/", "/accounts/acg", "/strategies/snr?tab=calendar"]) {
    await open(page, path);
    await expect(display(page), path).toHaveValue("r");
    await expect(day(page, "2026-12-01"), path).toContainText("+2.5R");
  }

  // Cash flow stays in dollars.
  await open(page, "/calendar");
  await page.getByRole("button", { name: "Cash flow" }).click();
  await expect(display(page)).toBeDisabled();
  await expect(first).toContainText("−$149.00");
  await expect(summary(page)).not.toContainText("R");
});

test("calendar cells are equal, full width and never clip their amounts", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:2", "72");
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const path of ["/", "/calendar", "/accounts/acg", "/strategies/snr?tab=calendar"]) {
      await open(page, path);
      await display(page).selectOption("both");
      if (path === "/calendar") await page.getByRole("button", { name: "Both" }).click();
      const cells = await page.locator(".calendar-day").evaluateAll((all) =>
        all.map((el) => {
          const box = el.getBoundingClientRect();
          return { w: Math.round(box.width), h: Math.round(box.height), clipped: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight };
        }),
      );
      expect(new Set(cells.map((c) => c.h)).size, `${path} ${width}`).toBe(1);
      expect(Math.max(...cells.map((c) => c.w)) - Math.min(...cells.map((c) => c.w)), `${path} ${width}`).toBeLessThanOrEqual(1);
      expect(cells.filter((c) => c.clipped), `${path} ${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${path} ${width}`).toBe(width);
    }
  }
});

test("Overview stacks Accounts and the calendar at full width, 16px apart", async ({ page }) => {
  await open(page, "/");
  const card = (name: string) => page.locator("[data-slot=card]", { has: page.getByRole("heading", { name, exact: true }) }).boundingBox();
  const [accounts, calendar, main] = [await card("Accounts"), await card("Trading calendar"), await page.locator(".main").boundingBox()];
  expect(accounts!.width).toBe(main!.width - 48);
  expect(calendar!.width).toBe(accounts!.width);
  expect(Math.round(calendar!.y - accounts!.y - accounts!.height)).toBe(16);
});

test("the theme control is compact and works from the keyboard", async ({ page }) => {
  await open(page, "/settings?tab=workspace");
  const group = page.getByRole("group", { name: "Theme" }).or(page.getByRole("radiogroup", { name: "Theme" }));
  const box = await group.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(64);
  expect(box!.width).toBeLessThanOrEqual(76);
  expect(box!.height).toBeGreaterThanOrEqual(32);
  expect(box!.height).toBeLessThanOrEqual(36);
  await expect(page.getByRole("radio", { name: "Dark mode" })).toBeChecked();
  await page.getByRole("radio", { name: "Dark mode" }).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: "Light mode" })).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.getByLabel("Enable dark mode")).not.toBeChecked();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

const bar = (page: Page, axis: "x" | "y") => page.locator(`.auto-scrollbar[data-axis=${axis}]`);
const opacity = (page: Page, axis: "x" | "y") => bar(page, axis).evaluate((el) => Number(getComputedStyle(el).opacity));

test("the page scrollbar fades in, drags, fades out and never moves the layout", async ({ page }) => {
  await open(page, "/");
  await page.mouse.move(700, 450);
  expect(await opacity(page, "y")).toBe(0);
  const width = await page.locator(".main").evaluate((el) => el.getBoundingClientRect().width);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => opacity(page, "y")).toBe(1);
  expect(await page.locator(".main").evaluate((el) => el.getBoundingClientRect().width)).toBe(width);
  const box = (await bar(page, "y").boundingBox())!;
  expect(box.width).toBe(6);
  await expect.poll(() => opacity(page, "y")).toBe(0);

  await page.mouse.move(1436, 450);
  await expect.poll(() => opacity(page, "y")).toBe(1);
  const before = await page.evaluate(() => window.scrollY);
  const thumb = (await bar(page, "y").boundingBox())!;
  await page.mouse.move(thumb.x + 3, thumb.y + 10);
  await page.mouse.down();
  await page.mouse.move(thumb.x + 3, thumb.y + 110, { steps: 4 });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 100);
  await page.mouse.up();
  await page.mouse.move(700, 450);
  await expect.poll(() => opacity(page, "y")).toBe(0);

  await page.keyboard.press("Home");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test("the sidebar and wide tables scroll on their own with their own bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 });
  await open(page, "/");
  const profile = page.getByRole("button", { name: "Trader account menu" });
  const anchored = (await profile.boundingBox())!.y;
  await page.locator("#sidebar .nav").hover();
  await page.mouse.wheel(0, 120);
  await expect.poll(() => page.locator("#sidebar .nav").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect.poll(() => opacity(page, "y")).toBe(1);
  expect((await bar(page, "y").boundingBox())!.width).toBe(4);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect((await profile.boundingBox())!.y).toBe(anchored);

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/accounts");
  const table = page.locator(".scroll-table").first();
  await table.evaluate((el) => el.scrollTo({ left: 60 }));
  await expect.poll(() => opacity(page, "x")).toBe(1);
  expect((await bar(page, "x").boundingBox())!.height).toBe(6);
  await expect.poll(() => opacity(page, "x")).toBe(0);
});

test("scrollbars do not animate with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/");
  expect(await bar(page, "y").evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
});
