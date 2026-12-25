import { expect, test, type Page } from "@playwright/test";
import { open } from "./hydrated";

/** P2J-R2: the motion system and the trading direction colours, on the synthetic demo. */
const ALLOWED = new Set(["opacity", "transform", "translate", "scale", "rotate", "clipPath", "backgroundColor", "color", "borderColor", "boxShadow", "strokeDashoffset", "blockSize", "contentVisibility"]);

/** Names of the CSS properties every running animation of the page moves, collected while `action` runs. */
async function moving(page: Page, action: () => Promise<unknown>) {
  await page.evaluate(() => {
    const w = window as unknown as { seen: Set<string>; watching: boolean };
    w.seen = new Set();
    w.watching = true;
    const look = () => {
      for (const a of document.getAnimations()) {
        for (const frame of (a.effect as KeyframeEffect | null)?.getKeyframes() ?? []) for (const key of Object.keys(frame)) w.seen.add(key);
      }
      if (w.watching) requestAnimationFrame(look);
    };
    look();
  });
  await action();
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    const w = window as unknown as { seen: Set<string>; watching: boolean };
    w.watching = false;
    return [...w.seen].filter((k) => !["offset", "computedOffset", "easing", "composite"].includes(k));
  });
}

test("changing the month, a filter and the page of a table animates without moving the layout", async ({ page }) => {
  await open(page, "/calendar");
  const month = await moving(page, () => page.getByRole("button", { name: "Previous month" }).click());
  expect(month).toContain("opacity");
  await open(page, "/journal");
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  const pages = await moving(page, () => page.getByRole("button", { name: "Next trades" }).click());
  expect(pages).toContain("opacity");
  for (const property of [...month, ...pages]) expect(ALLOWED.has(property) || /^(border|outline|background|text|caret|column|fill|stroke|webkit)/i.test(property), property).toBe(true);
});

test("reduced motion: the same actions work and nothing is animated", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await open(page, "/calendar");
  const title = page.locator(".trading-calendar strong").first();
  const before = await title.textContent();
  expect(await moving(page, () => page.getByRole("button", { name: "Previous month" }).click())).not.toContain("opacity");
  await expect(title).not.toHaveText(before!);
  await open(page, "/");
  expect(await moving(page, () => page.locator("#sidebar").getByRole("link", { name: "Journal", exact: true }).click())).not.toContain("transform");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Journal/);
  await context.close();
});

test("BUY is green and SELL is red in both themes, whatever the result, and each says so in words", async ({ page }) => {
  await open(page, "/journal");
  await page.getByLabel("Date range", { exact: true }).selectOption("all");
  await expect(page.locator("[data-side]").first()).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const found = await page.evaluate(() => {
      const value = (name: string) => {
        const el = document.body.appendChild(document.createElement("i"));
        el.style.color = `var(--${name})`;
        const color = getComputedStyle(el).color;
        el.remove();
        return color;
      };
      const want = { buy: value("positive"), sell: value("negative") } as Record<string, string>;
      return [...document.querySelectorAll<HTMLElement>("[data-side]")].map((el) => ({ side: el.dataset.side!, text: el.textContent!.trim(), right: getComputedStyle(el).color === want[el.dataset.side!] }));
    });
    expect(new Set(found.map((f) => f.side)).size).toBe(2);
    for (const f of found) {
      expect(f.right, `${theme} ${f.text}`).toBe(true);
      expect(f.text).toMatch(f.side === "buy" ? /^Buy/ : /^Sell/);
    }
  }
});

test("switching the theme eases once and leaves no trace", async ({ page }) => {
  await open(page, "/");
  await page.getByRole("button", { name: /light/i }).first().click();
  await expect(page.locator("html")).toHaveClass(/theme-fade/);
  await expect(page.locator("html")).not.toHaveClass(/theme-fade/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
