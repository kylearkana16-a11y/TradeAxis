import { expect, test, type Page } from "@playwright/test";

/** Interactions made before hydration are discarded, so wait until React has attached to the page. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => {
    const el = document.querySelector("main button, main a");
    return el !== null && Object.keys(el).some((key) => key.startsWith("__reactProps"));
  });
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const trigger = (page: Page) => page.getByRole("button", { name: "Trader account menu" });

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(`${m.text()} ${m.location().url}`));
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && new URL(r.url()).hostname !== "localhost") problems.push(`external request: ${r.url()}`);
  });
});
test.afterEach(() => expect(problems).toEqual([]));

test("profile edits update the sidebar, persist and can be cancelled", async ({ page }) => {
  await open(page, "/settings?tab=profile");
  await page.getByLabel("Full name").fill("Draft");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Full name")).toHaveValue("My Trading Profile");

  await page.getByLabel("Full name").fill("  Ana Cruz ");
  await page.getByLabel("Display name").fill("AxisTrader");
  await page.getByLabel("Trader bio").fill("Synthetic bio");
  await expect(trigger(page)).toContainText("My Trading Profile");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile changes saved in this browser.");
  await expect(page.getByLabel("Full name")).toHaveValue("Ana Cruz");
  await expect(page.locator(".profile-card")).toContainText("Ana Cruz");

  await page.reload();
  await expect(trigger(page)).toContainText("Ana Cruz");
  await expect(trigger(page)).toContainText("AxisTrader");
  await expect(trigger(page)).toContainText("AC");
  await expect(page.getByLabel("Trader bio")).toHaveValue("Synthetic bio");
});

test("a profile photo is checked, previewed, synchronized and removed without losing typed text", async ({ page }) => {
  await open(page, "/settings");
  const input = page.getByLabel("Upload profile image");
  const photos = page.getByAltText("Trader profile photo");
  await expect(page.getByRole("button", { name: "Remove photo" })).toBeDisabled();
  await input.setInputFiles({ name: "fake.png", mimeType: "image/png", buffer: Buffer.from("<html>") });
  await expect(page.getByRole("status")).toHaveText("Could not read the selected image.");
  await input.setInputFiles({ name: "big.png", mimeType: "image/png", buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
  await expect(page.getByRole("status")).toHaveText("Choose a supported image up to 2 MB.");
  await expect(photos).toHaveCount(0);

  await page.getByLabel("Display name").fill("Unsaved alias");
  await input.setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("status")).toHaveText("Profile image saved locally.");
  await expect(photos).toHaveCount(2);
  await expect(page.getByLabel("Display name")).toHaveValue("Unsaved alias");
  await page.reload();
  await expect(photos).toHaveCount(2);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(photos).toHaveCount(0);
  await page.reload();
  await expect(trigger(page)).toContainText("MT");
  await expect(photos).toHaveCount(0);
});

test("a photo that does not fit in browser storage is kept for the session and reported", async ({ page }) => {
  await open(page, "/settings");
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "tradeaxis.preview.profile") throw new DOMException("full", "QuotaExceededError");
      save.call(this, key, value);
    };
  });
  await page.getByLabel("Upload profile image").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("status")).toHaveText("Photo saved for this session only.");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("status")).toHaveText("Browser storage unavailable; edits remain for this session.");
});

test("settings sections, dark mode and Account Connections navigation work", async ({ page }) => {
  await open(page, "/settings");
  await page.getByRole("button", { name: "Workspace preferences" }).click();
  await expect(page).toHaveURL("/settings?tab=workspace");
  await page.getByLabel("Enable dark mode").check();
  await expect(page.getByRole("button", { name: "Switch to light mode" })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByLabel("Enable dark mode")).toBeChecked();
  await page.getByRole("button", { name: "Switch to light mode" }).click();
  await expect(page.getByLabel("Enable dark mode")).not.toBeChecked();

  await page.getByRole("button", { name: "Account connections" }).click();
  await page.getByRole("link", { name: "Open account connections" }).click();
  await expect(page).toHaveURL("/accounts/connections");
  await page.goBack();
  await expect(page.getByRole("link", { name: "Open account connections" })).toBeVisible();
});

test("demo sign-out lasts until the owner returns and keeps saved records", async ({ page }) => {
  await open(page, "/settings");
  await page.getByLabel("Full name").fill("Ana Cruz");
  await page.getByRole("button", { name: "Save changes" }).click();
  await trigger(page).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL("/signed-out");
  await expect(page.getByText("not an authenticated Supabase session")).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL("/signed-out");
  await page.goto("/accounts");
  await expect(page).toHaveURL("/signed-out");
  await expect(page.locator("#sidebar")).toHaveCount(0);

  await page.getByRole("link", { name: "Return to preview" }).click();
  await expect(page).toHaveURL("/");
  await expect(trigger(page)).toContainText("Ana Cruz");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
});

test("unknown addresses show the not-found page inside the app", async ({ page }) => {
  await page.goto("/unknown");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  await expect(page.locator("#sidebar")).toBeVisible();
  problems = problems.filter((p) => !p.includes("404"));
});
