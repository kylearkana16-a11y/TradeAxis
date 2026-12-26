import type { BrowserContext, Page } from "@playwright/test";

/**
 * Waits until hydration has committed. React attaches its props to elements while it is still rendering, a few hundred
 * milliseconds earlier, so those do not show that the page handles input yet.
 */
export const hydrated = (page: Page) => page.locator("html[data-hydrated]").waitFor({ state: "attached" });

/**
 * P2K.6: anything a page tried that its Content Security Policy forbids, in this window and in those it opened. Checked at every opening,
 * so each suite also proves that charts, previews, menus and reports work under the policy.
 */
const refusals = new WeakMap<BrowserContext, string[]>();

export async function open(page: Page, path: string) {
  let refused = refusals.get(page.context());
  if (!refused) {
    refusals.set(page.context(), (refused = []));
    page.context().on("console", (m) => /Content Security Policy/i.test(m.text()) && refusals.get(page.context())!.push(m.text()));
  }
  await page.goto(path);
  await hydrated(page);
  if (refused.length) throw new Error(`Refused by the Content Security Policy: ${refused.join(" | ")}`);
}

/**
 * Runs an action and waits until it has fully shown a scrollbar. The bar is there for under a second, so this watches every
 * frame from before the action; polling from outside the page can miss it on a busy computer.
 */
export async function showsBar(page: Page, axis: "x" | "y", action: () => Promise<unknown>) {
  const shown = page.waitForFunction(
    (a) => getComputedStyle(document.querySelector(`.auto-scrollbar[data-axis=${a}]`)!).opacity === "1",
    axis,
    { timeout: 5000 },
  );
  await Promise.all([shown, action()]);
}
