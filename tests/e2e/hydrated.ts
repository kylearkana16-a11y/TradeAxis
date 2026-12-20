import type { Page } from "@playwright/test";

/**
 * Waits until hydration has committed. React attaches its props to elements while it is still rendering, a few hundred
 * milliseconds earlier, so those do not show that the page handles input yet.
 */
export const hydrated = (page: Page) => page.locator("html[data-hydrated]").waitFor({ state: "attached" });

export async function open(page: Page, path: string) {
  await page.goto(path);
  await hydrated(page);
}
