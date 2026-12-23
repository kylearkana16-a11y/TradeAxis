import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const VIEWPORTS = [[320, 640], [360, 780], [375, 812], [390, 844], [430, 932], [768, 1024], [820, 1180], [1024, 768], [1440, 900], [1920, 1080]] as const;
const ROUTES = [
  "/", "/accounts", "/accounts/acg", "/accounts/personal?tab=monthly", "/accounts/acg?tab=cash", "/prop-firms", "/finances", "/calendar", "/calendar/2026-12-08",
  "/calendar/month/2026-12", "/journal", "/journal/T-1001", "/analytics", "/analytics?tab=monthly", "/analytics?tab=risk", "/strategies", "/strategies/snr", "/reports",
  "/certificates", "/imports", "/settings?tab=profile", "/settings?tab=workspace", "/accounts/connections",
];

/** Waits until layout and measured charts have settled at the current size. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let i = 0, last = ""; i < 60; i++) {
      await frame();
      const now = [...document.querySelectorAll(".recharts-surface")].map((s) => s.getBoundingClientRect().width).join() + document.documentElement.scrollWidth + document.body.scrollHeight;
      if (now === last && i > 3) return;
      last = now;
    }
  });

/** Text that is cut off, or that leaves its card, outside boxes that scroll on purpose. */
const cutText = (page: Page) =>
  page.evaluate(() => {
    const scrolls = (el: Element | null): boolean => !!el && el.tagName !== "MAIN" && (["auto", "scroll"].includes(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
    return [...document.querySelectorAll("main *")].flatMap((el) => {
      const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (!text || el.closest("svg, select, .sr-only, textarea, [hidden]") || !el.getClientRects().length || scrolls(el)) return [];
      const box = el.getBoundingClientRect();
      const card = el.closest("[data-slot=card]")?.getBoundingClientRect();
      const hidden = getComputedStyle(el).overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1;
      const outside = card && (box.right > card.right + 1 || box.left < card.left - 1);
      return hidden || outside ? [`${el.textContent!.trim().slice(0, 40)} (${hidden ? "cut" : "outside its card"})`] : [];
    });
  });

for (const theme of ["dark", "light"]) {
  test(`every page fits every screen size, ${theme}`, async ({ page }) => {
    test.setTimeout(420_000);
    await page.addInitScript((t) => localStorage.setItem("tradeaxis.theme", t), theme);
    for (const route of ROUTES) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, route);
      for (const [width, height] of VIEWPORTS) {
        await page.setViewportSize({ width, height });
        await settled(page);
        const label = `${route} at ${width}`;
        expect(await page.evaluate(() => document.documentElement.scrollWidth), label).toBe(width);
        expect(await cutText(page), label).toEqual([]);
        const wide = await page.evaluate(() => [...document.querySelectorAll("main [data-slot=chart]")].filter((c) => (c.querySelector(".recharts-surface")?.getBoundingClientRect().width ?? 0) > c.getBoundingClientRect().width + 1).length);
        expect(wide, `${label}: charts wider than their card`).toBe(0);
      }
    }
  });
}

test("the breakdown legend shows every name, amount and percentage in full", async ({ page }) => {
  const label = "Alpha Capital Group Evaluation Programme 200K Two-Step Swing Account Number Seven";
  await page.addInitScript((name) => {
    localStorage.setItem("tradeaxis.finance-type", "prop");
    localStorage.setItem("tradeaxis.preview.accountEdits", JSON.stringify({ acg: { label: name, size: 123456789.12 }, edge: { label: "Unbroken".repeat(9) } }));
    localStorage.setItem("tradeaxis.preview.tradeRisks", JSON.stringify({
      "T-1001": { initialRisk: 100, plannedRr: 2, net: 98765432.1 },
      "T-1002": { initialRisk: 100, plannedRr: 2, net: -87654321.09 },
    }));
  }, label);
  await open(page, "/");
  const legend = page.locator("[data-legend]");
  for (const [width, height] of VIEWPORTS) {
    await page.setViewportSize({ width, height });
    for (const kind of ["profit", "allocation", "distribution", "expenses", "activity", "strategy"]) {
      await page.getByLabel("Breakdown", { exact: true }).selectOption(kind);
      await settled(page);
      const at = `${kind} at ${width}`;
      const broken = await legend.evaluate((list) => {
        const card = list.closest("[data-slot=card]")!.getBoundingClientRect();
        return [...list.querySelectorAll("span:not([aria-hidden])")].filter((el) => {
          const box = el.getBoundingClientRect();
          return !box.height || box.left < card.left || box.right > card.right || el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline";
        }).map((el) => el.textContent);
      });
      expect(broken, at).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBe(width);
      const total = page.locator("[data-radial] .tabular-nums").first();
      const [amount, ring] = [(await total.boundingBox())!, (await page.locator("[data-radial]").boundingBox())!];
      expect(amount.width, at).toBeLessThanOrEqual(ring.width);
    }
    await page.getByLabel("Breakdown", { exact: true }).selectOption("profit");
    await expect(legend).toContainText(label);
    await expect(legend).toContainText("+$98,766,120.78");
    await expect(legend).toContainText("Loss");
  }
});

test("monthly bars are wide, follow their container and round away from zero", async ({ page }) => {
  // A losing November, beside a winning December.
  await page.addInitScript(() => localStorage.setItem("tradeaxis.preview.tradeRisks", JSON.stringify({ "T-901": { initialRisk: 80, plannedRr: 2, net: -1200 } })));
  await open(page, "/");
  const card = page.getByTestId("monthly-analytics");
  for (const [width, low, high] of [[1920, 36, 64], [1440, 36, 64], [1024, 36, 64], [768, 20, 40], [430, 12, 22], [390, 12, 20], [320, 11, 20]]) {
    await page.setViewportSize({ width, height: 900 });
    await settled(page);
    // Found and measured in one step: a redraw replaces the bars, and a replaced bar measures zero.
    const [november, december] = await card.evaluate((el) => [...el.querySelectorAll(".recharts-bar-rectangle path")].map((p) => { const b = (p as SVGGraphicsElement).getBBox(); return { width: b.width, top: b.y, bottom: b.y + b.height }; }));
    expect(december.width, String(width)).toBeGreaterThanOrEqual(low);
    expect(december.width, String(width)).toBeLessThanOrEqual(high);
    // Both meet at the zero line: one above, one below.
    expect(Math.abs(december.bottom - november.top), String(width)).toBeLessThan(1);
    expect(november.bottom, String(width)).toBeGreaterThan(november.top);
    const names = await card.locator(".recharts-xAxis-tick-labels text").evaluateAll((all) => all.map((t) => t.getBoundingClientRect()).map((b) => [b.left, b.right]));
    expect(names, String(width)).toHaveLength(12);
    for (let i = 1; i < 12; i++) expect(names[i][0], `${width}: month names overlap`).toBeGreaterThanOrEqual(names[i - 1][1]);
  }
});

test("a tap selects a month and a second tap opens it; the keyboard does both", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await open(page, "/");
  const card = page.getByTestId("monthly-analytics");
  const plot = card.locator(".recharts-cartesian-grid");
  await plot.scrollIntoViewIfNeeded();
  const tapMonth = async (index: number) => {
    const box = (await plot.boundingBox())!;
    await page.touchscreen.tap(box.x + (box.width * (index + 0.5)) / 12, box.y + box.height / 3);
  };
  await tapMonth(10);
  await expect(card.getByLabel("Month", { exact: true })).toHaveValue("2026-11");
  // A month without a bar can be selected too.
  await tapMonth(2);
  await expect(card.getByLabel("Month", { exact: true })).toHaveValue("2026-03");
  await expect(page).toHaveURL("/");
  await tapMonth(2);
  await expect(page).toHaveURL(/\/calendar\/month\/2026-03/);
  await context.close();
});

test("the account chart and its table show the same months", async ({ page }) => {
  for (const id of ["acg", "personal", "old"]) {
    await open(page, `/accounts/${id}?tab=monthly`);
    const card = page.getByTestId("monthly-analytics");
    const rows = await card.locator("tbody tr").evaluateAll((all) => all.map((r) => [...r.children].map((c) => c.textContent!)));
    expect(rows.length, id).toBeGreaterThan(0);
    const [chart, table] = [await card.locator("[data-slot=chart]").boundingBox(), await card.locator("table").boundingBox()];
    expect(chart!.y + chart!.height, id).toBeLessThan(table!.y);
    for (const [metric, column] of [["count", 1], ["winRate", 2], ["profitFactor", 3], ["net", 4]] as const) {
      await card.getByLabel("Monthly metric").selectOption(metric);
      for (const row of rows) {
        const name = new Date(`${row[0]}-15`).toLocaleString("en-US", { month: "short" });
        const option = card.getByLabel("Month", { exact: true }).locator("option", { hasText: new RegExp(`^${name} `) });
        await expect(option, `${id} ${metric}`).toHaveText(`${name} 2026: ${row[column] === "N/A" ? "no value" : row[column]}`);
      }
    }
  }
  await page.getByLabel("Month", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/calendar\/month\/2026-\d\d\?scope=old/);
});

test("a strategy has monthly results without capital or cash figures", async ({ page }) => {
  await open(page, "/strategies/snr");
  const options = page.getByTestId("monthly-analytics").getByLabel("Monthly metric").locator("option");
  await expect(options).toHaveText(["Net P&L", "Realized R", "Win rate", "Closed trades", "Profit factor", "Profit retention"]);
});

test("navigation marks the pressed page at once and keeps the shell", async ({ page }) => {
  await open(page, "/");
  await page.locator("#sidebar").evaluate((el) => el.setAttribute("data-kept", "yes"));
  for (const [name, href] of [["Accounts", "/accounts"], ["Analytics", "/analytics"], ["Journal", "/journal"], ["Overview", "/"]]) {
    await page.locator("#sidebar").getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(href);
    await expect(page.locator("#sidebar a.active")).toHaveCount(1);
    await expect(page.locator("#sidebar a.active")).toHaveAccessibleName(name);
    await expect(page.locator("#sidebar [data-pending]")).toHaveCount(0);
  }
  await page.goBack();
  await expect(page.locator("#sidebar a.active")).toHaveAccessibleName("Journal");
  await expect(page.locator("#sidebar")).toHaveAttribute("data-kept", "yes");
});

test("a page chosen while another one is still opening wins", async ({ page }) => {
  await open(page, "/finances");
  const link = (name: string) => page.locator("#sidebar").getByRole("link", { name, exact: true });
  for (let i = 0; i < 3; i++) {
    // Both clicks in one task: the first page cannot have opened in between.
    await link("Overview").evaluate((overview) => {
      document.querySelector<HTMLElement>('#sidebar a[href="/prop-firms"]')!.click();
      (overview as HTMLElement).click();
    });
    await expect(page.locator(".ov-finance-box .metric-val"), `visit ${i}`).toHaveCount(4);
    await expect(page).toHaveURL("/");
    await expect(page.locator("#sidebar [data-pending]")).toHaveCount(0);
    await link("Finances").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Finances");
  }
});

test("a change on one page shows on the others without a reload", async ({ page }) => {
  await open(page, "/");
  const net = page.locator(".metric-val").nth(4);
  await expect(net).toHaveText("+$3,279.78");
  await page.getByRole("button", { name: /^View 2026-12-01 / }).click();
  await page.getByRole("button", { name: "Open journal for T-1001" }).click();
  await page.getByLabel("Primary trade strategy").selectOption("breakout");
  await page.getByRole("button", { name: "Save journal" }).click();
  await page.getByLabel("Net realized P&L (USD)").fill("280");
  await page.getByRole("button", { name: "Save correction" }).click();
  await expect(page.getByText("Net result correction saved.")).toBeVisible();
  await page.locator("#sidebar").getByRole("link", { name: "Overview", exact: true }).click();
  await expect(net).toHaveText("+$3,379.78");
  await expect(page.locator(".calendar-summary")).toContainText("+$3,379.78");
  await expect(page.getByTestId("monthly-analytics")).toContainText("+$3,379.78");
  await page.locator("#sidebar").getByRole("link", { name: "Analytics", exact: true }).click();
  await expect(page.locator(".metric-val").first()).toHaveText("+$3,379.78");
});
