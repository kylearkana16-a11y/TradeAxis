import { expect, test } from "@playwright/test";

const ROUTES = [
  "/", "/accounts", "/accounts/acg", "/accounts/acg?tab=cash", "/accounts/personal", "/accounts/connections", "/prop-firms", "/finances",
  "/calendar", "/calendar/2026-12-18", "/journal", "/journal/T-1001", "/analytics", "/strategies", "/strategies/snr",
  "/strategies/snr?tab=rules", "/certificates", "/reports", "/imports", "/settings", "/settings?tab=connections", "/settings?tab=workspace",
  "/signed-out",
];

const HEIGHTS: Record<number, number> = { 1920: 1080, 1440: 900, 768: 1024, 390: 844 };

for (const theme of ["light", "dark"]) {
  test(`every route renders in ${theme} at desktop, tablet and mobile widths`, async ({ page }) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(`${page.url()} ${m.text()}`));
    page.on("pageerror", (e) => problems.push(`${page.url()} ${e.message}`));
    await page.addInitScript((value) => localStorage.setItem("tradeaxis.theme", value), theme);
    for (const route of ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), route).toBe(200);
      await expect(page.getByRole("heading", { level: 1 }), route).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.dataset.theme), route).toBe(theme);
      for (const width of [1920, 1440, 768, 390]) {
        await page.setViewportSize({ width, height: HEIGHTS[width] });
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width}`).toBe(width);
      }
    }
    expect(problems).toEqual([]);
  });
}

test("every internal link opens a page", async ({ page }) => {
  const links = new Set<string>();
  for (const route of ROUTES) {
    await page.goto(route);
    for (const href of await page.locator("a[href]").evaluateAll((all) => all.map((a) => a.getAttribute("href")!))) {
      expect(href, route).toMatch(/^\/(?!\/)/);
      links.add(href);
    }
  }
  expect(links.size).toBeGreaterThan(10);
  for (const href of links) {
    await page.goto(href);
    await expect(page.getByRole("heading", { level: 1 }), href).toBeVisible();
    await expect(page.getByText("Page not found"), href).toHaveCount(0);
  }
});
