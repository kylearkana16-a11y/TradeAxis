import { expect, test, type Page } from "@playwright/test";
import { hydrated, open, showsBar } from "./hydrated";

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
  await page.getByRole("button", { name: "Save journal" }).click();
}

test("trade risk is validated, saved and drives realized R", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:5", "0");
  await expect(page.getByRole("alert").filter({ hasText: "greater than zero" })).toBeVisible();
  // A rejected entry changes nothing: the sample risk still counts.
  await expect(page.locator(".metric-val").last()).toHaveText("+2.16R");
  await saveRisk(page, "T-1001", "1:5", "72");
  await expect(page.locator(".metric-val").last()).toHaveText("+2.5R");
  await page.reload();
  await hydrated(page);
  await expect(page.locator(".metric-val").last()).toHaveText("+2.5R");
  await expect(page.getByLabel("Planned risk : reward")).toHaveValue("1:5");
  await expect(page.getByLabel("Initial risk (USD)")).toHaveValue("72.00");
});

test("quick ratios, planned amounts and a corrected result recalculate R everywhere", async ({ page }) => {
  await open(page, "/journal/T-1001");
  const preset = page.getByLabel("Quick ratio");
  const ratio = page.getByLabel("Planned risk : reward");
  expect(await preset.locator("option").allTextContents()).toEqual(["1:1", "1:2", "1:3", "1:4", "1:5", "1:6", "1:7", "1:10", "Custom"]);
  await page.getByLabel("Planned risk (USD)").fill("100");
  await preset.selectOption("5");
  await expect(ratio).toHaveValue("1:5");
  await expect(page.getByLabel("Planned reward (USD)")).toHaveValue("500.00");
  await page.getByLabel("Planned reward (USD)").fill("235");
  await expect(ratio).toHaveValue("1:2.35");
  await expect(preset).toHaveValue("custom");
  await preset.selectOption("5");
  await page.getByLabel("Initial risk (USD)").fill("100");
  await page.getByRole("button", { name: "Save journal" }).click();
  await expect(page.getByText("Saved locally in this preview.")).toBeVisible();
  // The net result is a separate, audited correction: Save Journal never changes it.
  await expect(page.locator(".metric-val").first()).toHaveText("+$180.00");
  await page.getByLabel("Net realized P&L (USD)").fill("350");
  await page.getByRole("button", { name: "Save correction" }).click();
  // Planned 1:5, earned 350 on 100: +3.5R, not +5R.
  await expect(page.locator(".metric-val").first()).toHaveText("+$350.00");
  await expect(page.locator(".metric-val").last()).toHaveText("+3.5R");
  await expect(page.getByText("Corrected. Recorded: +$180.00")).toBeVisible();

  // 170 more than recorded, on every page.
  for (const [path, net] of [["/", "+$3,449.78"], ["/analytics", "+$3,449.78"], ["/calendar/month/2026-12?scope=acg", "+$1,038.68"]]) {
    await open(page, path);
    await expect(page.locator("main .metric-val").filter({ hasText: net }).first(), path).toBeVisible();
  }
  await open(page, "/journal/T-1001");
  await page.getByLabel("Net realized P&L (USD)").fill("180");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.locator(".metric-val").first()).toHaveText("+$180.00");
  await expect(page.getByText(/^Corrected/)).toHaveCount(0);
});

test("the display choice persists and applies to every trading calendar", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:2", "72");
  await expect(page.getByText("Saved locally in this preview.")).toBeVisible();

  await open(page, "/calendar");
  const first = day(page, "2026-12-01");
  await expect(first).toContainText("+$341.67");
  await expect(first).not.toContainText("R");
  await display(page).selectOption("both");
  await expect(first).toContainText("+$341.67");
  // +180 on 72, −83.33 and +245 on 83.33 each.
  await expect(first).toContainText("+4.44R");
  await expect(first).not.toContainText("R: ");
  // One of the four trades of 3 December has no initial risk. It is left out, never 0R, and one notice says so for the month.
  await expect(day(page, "2026-12-03")).toHaveAccessibleName(/from 3 of 4 trades/);
  await expect(day(page, "2026-12-03")).not.toContainText("of 4");
  await expect(page.getByText(/^Realized R coverage: 39 of 42 trades\. The result is partial/)).toHaveCount(1);

  await page.reload();
  await hydrated(page);
  await expect(display(page)).toHaveValue("both");
  await display(page).selectOption("r");
  await expect(first).not.toContainText("$");
  for (const [path, r] of [["/", "+4.44R"], ["/accounts/acg", "+2.5R"], ["/strategies/snr?tab=calendar", "+2.5R"]]) {
    await open(page, path);
    await expect(display(page), path).toHaveValue("r");
    await expect(day(page, "2026-12-01"), path).toContainText(r);
  }

  // Cash flow stays in dollars.
  await open(page, "/calendar");
  await page.getByRole("button", { name: "Cash flow" }).click();
  await expect(display(page)).toBeDisabled();
  await expect(first).toContainText("−$149.00");
  await expect(summary(page)).not.toContainText("R");
});

test("weekly totals and the monthly summary reconcile and follow the display", async ({ page }) => {
  const weeks = page.locator(".calendar-week");
  const dollars = async (cells: typeof weeks) =>
    (await cells.locator(".calendar-amount").allTextContents()).reduce((sum, t) => sum + Number(t.replace("−", "-").replace(/[+$,]/g, "")), 0);
  for (const path of ["/", "/calendar", "/accounts/acg", "/strategies/snr?tab=calendar"]) {
    await open(page, path);
    await display(page).selectOption("usd");
    await expect(weeks, path).toHaveCount(5);
    // The column header is enough: a total holds its amount and nothing else.
    for (const text of await weeks.allTextContents()) expect(text, path).toMatch(/^([+−]?\$[\d,]+\.\d\d)?$/);
    const total = await dollars(weeks);
    expect(await dollars(page.locator(".calendar-day")), path).toBeCloseTo(total, 2);
    const net = await summary(page).locator("div", { hasText: "Net P&L" }).locator("dd").textContent();
    expect(Number(net!.replace("−", "-").replace(/[+$,]/g, "")), path).toBeCloseTo(total, 2);
    const labels = await summary(page).locator("dt").allTextContents();
    // Break-even days appear only when there are some.
    expect(labels.filter((l) => l !== "Breakeven days"), path).toEqual(["Monthly net P&L", "Trading days", "Winning days", "Losing days", "Closed trades"]);
  }
  await display(page).selectOption("r");
  await expect(summary(page).locator("dt")).toHaveText(["Total winning R", "Total losing R", "Net realized R"]);
  await expect(summary(page)).not.toContainText("$");

  // A gain needs accounts with a base; a strategy has none, and the calendar says so.
  await display(page).selectOption("gain");
  await expect(page.getByText(/^Gain % is N\/A\. Account returns are not split/)).toBeVisible();
  await open(page, "/calendar");
  await expect(page.getByText(/^Gain % is N\/A/)).toHaveCount(0);
  await expect(summary(page).locator("div", { hasText: "Monthly gain" }).locator("dd")).toHaveText("+2.65%");
  await page.getByLabel("Calendar account scope").selectOption("acg");
  await expect(page.getByText(/^Gain % is N\/A/)).toHaveCount(0);
  await expect(summary(page).locator("div", { hasText: "Monthly gain" }).locator("dd")).toHaveText("+1.73%");
  await expect(weeks.first()).toContainText("%");
  await page.reload();
  await hydrated(page);
  await expect(display(page)).toHaveValue("gain");
});

const MONEY = /^[+−]?\$[\d,]+\.\d\d$/;
const R = /^([+−]?[\d.]+R|N\/A)$/;
const GAIN = /^([+−]?\d+\.\d\d%|N\/A)$/;

test("each display shows its own figures in days, weeks and the monthly summary, and nothing else", async ({ page }) => {
  const NOTICE = page.getByText(/^Realized R coverage/);
  const modes = [
    { value: "usd", day: [MONEY, /^\d+ trades?$/], week: [MONEY], boxes: null, notice: 0 },
    { value: "r", day: [R], week: [R], boxes: ["Total winning R", "Total losing R", "Net realized R"], notice: 1 },
    { value: "both", day: [MONEY, R], week: [MONEY, R], boxes: ["Monthly net P&L", "Monthly realized R"], notice: 1 },
    { value: "gain", day: [GAIN], week: [GAIN], boxes: ["Monthly gain"], notice: 0 },
  ];
  /** Text of every figure in a cell, without the day number. */
  const figures = (selector: string) =>
    page.locator(selector).evaluateAll((cells) => cells.map((c) => [...c.querySelectorAll(".calendar-amount, .calendar-note")].map((e) => e.textContent!)).filter((f) => f.length));
  for (const path of ["/", "/calendar", "/calendar/month/2026-12", "/accounts/acg", "/strategies/snr?tab=calendar"]) {
    await open(page, path);
    for (const mode of modes) {
      await display(page).selectOption(mode.value);
      for (const [selector, expected] of [[".calendar-day", mode.day], [".calendar-week", mode.week]] as const) {
        const cells = await figures(selector);
        expect(cells.length, `${path} ${mode.value}`).toBeGreaterThan(0);
        for (const cell of cells) {
          expect(cell, `${path} ${mode.value} ${selector}`).toHaveLength(expected.length);
          cell.forEach((text, i) => expect(text, `${path} ${mode.value} ${selector}`).toMatch(expected[i]));
        }
      }
      if (mode.boxes) await expect(summary(page).locator("dt"), `${path} ${mode.value}`).toHaveText(mode.boxes);
      // SNR's December trades all have a risk, and so do those of ACG: nothing to disclose there.
      await expect(NOTICE, `${path} ${mode.value}`).toHaveCount(path === "/accounts/acg" ? 0 : path.startsWith("/strategies") ? await NOTICE.count() : mode.notice);
    }
  }

  await open(page, "/calendar");
  await page.getByRole("button", { name: "Cash flow" }).click();
  for (const selector of [".calendar-day", ".calendar-week"]) for (const cell of await figures(selector)) expect([cell.length, MONEY.test(cell[0])], selector).toEqual([1, true]);
  await expect(summary(page).locator("dt")).toHaveText(["Monthly net cash flow"]);
  // The same figure as Monthly Analytics and the Overview card.
  await expect(summary(page).locator("dd")).toHaveText("+$1,474.00");
  await expect(NOTICE).toHaveCount(0);
});

test("a cell takes its colour from the figure it shows", async ({ page }) => {
  await open(page, "/calendar");
  const classes = (date: string) => day(page, date).locator(".calendar-amount").evaluateAll((all) => all.map((e) => (e.className.includes("positive") ? "green" : e.className.includes("negative") ? "red" : "neutral")));
  // 15 December: +$99.67, but the winner of $183 has no initial risk, so the known R is −1R.
  for (const [mode, tone, colors] of [["usd", "gain", ["green"]], ["r", "loss", ["red"]], ["both", "flat", ["green", "red"]]] as const) {
    await display(page).selectOption(mode);
    await expect(day(page, "2026-12-15"), mode).toHaveAttribute("data-tone", tone);
    expect(await classes("2026-12-15"), mode).toEqual(colors);
  }
  // 7 December: +$28.34 and +3R −3R on unequal risks. 0R is neutral, not a gain.
  await display(page).selectOption("r");
  await expect(day(page, "2026-12-07")).toContainText("0R");
  await expect(day(page, "2026-12-07")).toHaveAttribute("data-tone", "flat");
  expect(await classes("2026-12-07")).toEqual(["neutral"]);
  await expect(day(page, "2026-12-20")).toHaveAttribute("data-tone", "none");
});

test("the grid is one block of eight columns and phones scroll it inside its box", async ({ page }) => {
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "/calendar");
    const grid = await page.locator(".calendar-grid").evaluate((el) => {
      const boxes = [...el.children].slice(0, 16).map((c) => c.getBoundingClientRect());
      return {
        columns: getComputedStyle(el).gridTemplateColumns.split(" ").length,
        gaps: boxes.slice(1, 8).map((b, i) => Math.round(b.left - boxes[i].right)),
        rowGap: Math.round(boxes[8].top - boxes[0].bottom),
        radius: [...el.children].map((c) => getComputedStyle(c).borderRadius).filter((r) => r !== "0px"),
      };
    });
    expect(grid, String(width)).toEqual({ columns: 8, gaps: [0, 0, 0, 0, 0, 0, 0], rowGap: 0, radius: [] });
    const box = page.locator(".calendar-scroll");
    expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth), String(width)).toBe(width === 390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.locator(".calendar-scroll").evaluate((el) => el.scrollTo({ left: 999 }));
  await expect(page.locator(".calendar-week").first()).toBeInViewport({ ratio: 1 });
});

test("calendar cells are equal, full width and never clip their amounts", async ({ page }) => {
  await saveRisk(page, "T-1001", "1:2", "72");
  for (const [width, height] of [[1440, 900], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const path of ["/", "/calendar", "/accounts/acg", "/strategies/snr?tab=calendar"]) {
      await open(page, path);
      await display(page).selectOption("both");
      if (path === "/calendar") await page.getByRole("button", { name: "Both" }).click();
      const cells = await page.locator(".calendar-day, .calendar-week").evaluateAll((all) =>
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

test("Overview shows the calendar at full width, 16px below the charts", async ({ page }) => {
  await open(page, "/");
  const card = (name: string) => page.locator("[data-slot=card]", { has: page.getByRole("heading", { name, exact: true }) }).boundingBox();
  const [chart, calendar, main] = [await card("Performance"), await card("Trading calendar"), await page.locator(".main").boundingBox()];
  expect(calendar!.width).toBe(main!.width - 48);
  expect(Math.round(calendar!.y - chart!.y - chart!.height)).toBe(16);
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
  await expect(page.getByRole("radio", { name: "Light mode" })).toBeFocused();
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
  await showsBar(page, "y", () => page.mouse.wheel(0, 300));
  expect(await page.locator(".main").evaluate((el) => el.getBoundingClientRect().width)).toBe(width);
  const box = (await bar(page, "y").boundingBox())!;
  expect(box.width).toBe(6);
  await expect.poll(() => opacity(page, "y")).toBe(0);

  await showsBar(page, "y", () => page.mouse.move(1436, 450));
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
  await showsBar(page, "y", () => page.mouse.wheel(0, 120));
  await expect.poll(() => page.locator("#sidebar .nav").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect((await bar(page, "y").boundingBox())!.width).toBe(4);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect((await profile.boundingBox())!.y).toBe(anchored);

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/accounts");
  const table = page.locator(".scroll-table").first();
  await showsBar(page, "x", () => table.evaluate((el) => el.scrollTo({ left: 60 })));
  expect((await bar(page, "x").boundingBox())!.height).toBe(6);
  await expect.poll(() => opacity(page, "x")).toBe(0);
});

test("scrollbars do not animate with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "/");
  expect(await bar(page, "y").evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
});
