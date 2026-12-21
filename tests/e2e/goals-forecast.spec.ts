import { expect, test, type Page } from "@playwright/test";
import { hydrated, open } from "./hydrated";

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
});
test.afterEach(() => expect(problems).toEqual([]));

const goals = (page: Page) => page.getByTestId("goals").locator("tbody tr");

test("a goal follows the records, can be edited and is deleted after a confirmation", async ({ page }) => {
  await open(page, "/analytics?tab=goals");
  await expect(goals(page)).toHaveText(["No goals yet."]);
  await page.getByRole("button", { name: "Add goal" }).click();
  await page.getByLabel("Applies to").selectOption("acg");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(page.getByText("Enter a target above zero, with two decimals maximum.")).toBeVisible();
  await page.getByLabel("Target (USD)").fill("1000");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(page.getByText("Goal saved.")).toBeVisible();
  await expect(goals(page)).toContainText("$868.68 of $1,000.00");
  await expect(goals(page)).toContainText("In progress");

  await page.reload();
  await hydrated(page);
  await page.getByRole("button", { name: "Edit Profit target" }).click();
  await page.getByLabel("Target (USD)").fill("800");
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect(goals(page)).toHaveCount(1);
  await expect(goals(page)).toContainText("Reached");

  // The same goal is on its account, and only there.
  await open(page, "/accounts/acg?tab=goals");
  await expect(goals(page)).toContainText("Profit target");
  await open(page, "/accounts/edge?tab=goals");
  await expect(goals(page)).toHaveText(["No goals yet."]);

  await open(page, "/analytics?tab=goals");
  await page.getByRole("button", { name: "Delete Profit target" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(goals(page)).toContainText("Profit target");
  await page.getByRole("button", { name: "Delete Profit target" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete goal" }).click();
  await expect(goals(page)).toHaveText(["No goals yet."]);
});

test("a prop firm loss rule needs its account and the owner's own basis", async ({ page }) => {
  await open(page, "/analytics?tab=goals");
  await page.getByRole("button", { name: "Add goal" }).click();
  await page.getByLabel("Goal", { exact: true }).selectOption("maxLoss");
  await page.getByLabel("Target (USD)").fill("300");
  await page.getByLabel(/This is a rule of my prop firm/).check();
  const save = page.getByRole("button", { name: "Save goal" });
  await save.click();
  await expect(page.getByText("A prop firm rule needs one prop firm account.")).toBeVisible();
  await page.getByLabel("Applies to").selectOption("acg");
  await save.click();
  await expect(page.getByText("Choose how the overall loss is measured.")).toBeVisible();
  await page.getByLabel("Loss measured").selectOption("peak");
  await save.click();
  await expect(goals(page)).toContainText("Prop firm rule · From the highest realized profit (trailing)");
  await expect(goals(page)).toContainText("Within limit");
});

test("the forecast recalculates, refuses impossible input and is labelled hypothetical", async ({ page }) => {
  await open(page, "/analytics?tab=forecast");
  const result = page.getByTestId("forecast-result");
  await expect(page.getByText(/not a prediction, a guarantee or advice/)).toBeVisible();
  await expect(result.locator(".chart-summary strong")).toHaveText("$11,250.00");
  await page.getByLabel("Risk method").selectOption("compound");
  await expect(page.getByLabel("Risk per trade (%)")).toHaveValue("1");
  await expect(result.locator(".chart-summary strong")).toHaveText("$12,832.26");
  await page.getByLabel("Win rate (%)").fill("120");
  await expect(page.getByText("Win rate must be from 0 to 100.")).toBeVisible();
  await expect(result).toHaveCount(0);
});

test("mobile layouts do not overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["goals", "forecast"]) {
    await open(page, `/analytics?tab=${tab}`);
    if (tab === "goals") await page.getByRole("button", { name: "Add goal" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBe(390);
  }
});
