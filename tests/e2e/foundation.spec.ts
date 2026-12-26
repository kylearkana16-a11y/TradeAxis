import { expect, test, type Page } from "@playwright/test";
import { hydrated, open } from "./hydrated";

const PAGES = [
  ["Accounts", "/accounts"], ["Prop Firms", "/prop-firms", "Prop firms"], ["Finances", "/finances"], ["Calendar", "/calendar"],
  ["Journal", "/journal", "Trade journal"], ["Analytics", "/analytics"], ["Strategies", "/strategies"], ["Reports", "/reports"],
  ["Certificates", "/certificates"], ["Imports", "/imports"], ["Overview", "/"],
];

const sidebarWidth = (page: Page) => page.locator("#sidebar").evaluate((el) => el.getBoundingClientRect().width);
let problems: string[];

test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).hostname !== "localhost") problems.push(`external request: ${r.url()}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test("sidebar navigation reaches every section", async ({ page }) => {
  await open(page, "/");
  for (const [name, path, title = name] of PAGES) {
    const link = page.locator("#sidebar").getByRole("link", { name, exact: true });
    await link.click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(link).toHaveAttribute("aria-current", "page");
  }
});

test("every answer carries the browser protections, and they last while the app is used", async ({ page, request }) => {
  for (const path of ["/", "/analytics", "/icon.svg", "/missing"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("same-origin");
    expect(headers["permissions-policy"], path).toContain("camera=()");
    expect(headers["cross-origin-opener-policy"], path).toBe("same-origin");
    // Plain http here: a browser must not be told to insist on https.
    expect(headers["strict-transport-security"], path).toBeUndefined();
    expect(headers["x-powered-by"], path).toBeUndefined();
    if (path !== "/icon.svg") expect(headers["content-security-policy"], path).toMatch(/object-src 'none'.*frame-ancestors 'none'/);
  }
  await open(page, "/");
  for (const [name, path, heading = name] of PAGES) {
    await page.locator("#sidebar").getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
  }
  await open(page, "/");
});

test("theme and sidebar collapse persist across reloads", async ({ page }) => {
  await open(page, "/");
  const expanded = await sidebarWidth(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("radio", { name: "Light mode" }).click();
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect.poll(() => sidebarWidth(page)).toBe(64);
  await page.reload();
  await hydrated(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect.poll(() => sidebarWidth(page)).toBe(64);
  await page.getByRole("radio", { name: "Dark mode" }).click();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(() => sidebarWidth(page)).toBe(expanded);
});

test("profile menu sits at the sidebar bottom and opens upward", async ({ page }) => {
  await open(page, "/");
  const trigger = page.getByRole("button", { name: "Trader account menu" });
  await trigger.click();
  const menu = page.getByRole("menu");
  const [above, anchor] = [await menu.boundingBox(), await trigger.boundingBox()];
  expect(above!.y + above!.height).toBeLessThanOrEqual(anchor!.y);
  expect(anchor!.y).toBeGreaterThan(800);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await trigger.click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL("/settings?tab=profile");
  await trigger.click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await page.getByRole("link", { name: "Return to preview" }).click();
  await expect(page).toHaveURL("/");
});

test("mobile navigation opens, navigates and closes without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.locator("#sidebar")).toBeInViewport();
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(page).toHaveURL("/journal");
  await expect(page.locator("#sidebar")).not.toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});
