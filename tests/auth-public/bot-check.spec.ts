import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { open } from "../e2e/hydrated";

/**
 * P2K.6: the forms with Cloudflare Turnstile switched on (second server of playwright.public.config.ts). Cloudflare is played by this file: its
 * script in the browser and its verification on this computer. Nothing is sent to Cloudflare.
 */
const PORT = Number(process.env.PORT ?? "3000") + 10;
const SITE = `http://localhost:${PORT}`;
const MAIL = process.env.MAIL_URL ?? "http://127.0.0.1:54324";
const SHOTS = "artifacts/acceptance/p2k6-bot-check";
const RUN = Date.now().toString(36);

let verifier: Server;
let asked: { secret?: string; response?: string }[] = [];
const used = new Set<string>();

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  verifier = createServer((request, response) => {
    let body = "";
    request.on("data", (d) => (body += d));
    request.on("end", () => {
      const sent = JSON.parse(body) as { secret?: string; response?: string };
      asked.push(sent);
      const token = sent.response ?? "";
      // Tokens of the script below: person:<form>:<number>.
      const [kind, action] = token.split(":");
      const codes = kind !== "person" ? ["invalid-input-response"] : used.has(token) ? ["timeout-or-duplicate"] : [];
      used.add(token);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(codes.length ? { success: false, "error-codes": codes } : { success: true, action, hostname: "localhost" }));
    });
  });
  await new Promise<void>((resolve) => verifier.listen(PORT + 1, "127.0.0.1", resolve));
});
test.afterAll(() => new Promise((resolve) => verifier.close(resolve)));

/** `answers`: what the widget does each time it runs; the last one repeats. */
async function cloudflare(page: Page, answers: ("person" | "robot" | "error" | "silent")[]) {
  asked = [];
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `(() => { const plan = ${JSON.stringify(answers)}; const stamp = Math.random().toString(36).slice(2); let n = 0, options, box;
        const run = () => { const next = plan[Math.min(n++, plan.length - 1)]; box.textContent = "Verification"; box.style.cssText = "height:65px;border:1px solid";
          if (next === "error") setTimeout(() => options["error-callback"]("300010"), 50);
          else if (next !== "silent") setTimeout(() => options.callback(next + ":" + options.action + ":" + stamp + n), 50); };
        window.turnstile = { render(e, o) { box = e; options = o; run(); return "w"; }, reset: run, remove() {} }; })();`,
    }),
  );
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const mails = async (to: string) => (await (await fetch(`${MAIL}/api/v1/messages`)).json()).messages.filter((m: { To: { Address: string }[] }) => m.To[0].Address === to).length;

test("registration sends its message only after the verification, once per token", async ({ page }) => {
  await cloudflare(page, ["robot", "person"]);
  const email = `bot-${RUN}@example.com`;
  await open(page, `${SITE}/register`);
  await page.getByLabel("Email address").fill(email);
  await button(page, "Create account").click();
  await expect(page.getByRole("alert").filter({ hasText: "The verification was not accepted" })).toBeVisible();
  expect(await mails(email)).toBe(0);
  // A new check started by itself.
  await expect(page.getByText("Verification complete.")).toBeVisible();
  await button(page, "Create account").click();
  await expect(page.getByText("Request received.")).toBeVisible();
  await expect.poll(() => mails(email), { timeout: 15_000 }).toBe(1);
  expect(asked.map((a) => [a.secret, a.response?.split(":").slice(0, 2).join(":")])).toEqual([["local-secret-key", "robot:register"], ["local-secret-key", "person:register"]]);
  expect(await page.content()).not.toContain("local-secret-key");
});

test("a form without a token is refused by the server, whatever the page allows", async ({ page }) => {
  await cloudflare(page, ["silent"]);
  for (const [path, name] of [["/login", "Sign in"], ["/login/code", "Send message"], ["/forgot-password", "Send reset link"], ["/register", "Create account"]]) {
    await open(page, SITE + path);
    await page.getByLabel("Email address").fill(`none-${RUN}@example.com`);
    if (path === "/login") await page.getByLabel("Password", { exact: true }).fill("some long password 1");
    await expect(button(page, name), path).toBeDisabled();
    await page.locator("form").evaluate((form) => {
      const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
      submit.disabled = false;
      (form as HTMLFormElement).requestSubmit(submit);
    });
    await expect(page.getByRole("alert").filter({ hasText: "Complete the verification" }), path).toBeVisible();
  }
  expect(asked).toEqual([]);
});

test("a verification that cannot load or fails says so and can be tried again", async ({ page }) => {
  await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  await open(page, `${SITE}/login`);
  await expect(page.getByRole("status").filter({ hasText: "could not be completed" })).toBeVisible();
  await expect(button(page, "Sign in")).toBeDisabled();
  await page.unroute("https://challenges.cloudflare.com/**");
  await cloudflare(page, ["error", "person"]);
  await button(page, "Try the verification again").press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "could not be completed" })).toBeVisible();
  await button(page, "Try the verification again").press("Enter");
  await expect(page.getByText("Verification complete.")).toBeVisible();
  await expect(button(page, "Sign in")).toBeEnabled();
  // A wrong password uses the token up; the next attempt has a new one.
  for (let i = 0; i < 2; i++) {
    await page.getByLabel("Email address").fill(`none-${RUN}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill("some long password 1");
    await button(page, "Sign in").click();
    await expect.poll(() => asked.length).toBe(i + 1);
    await expect(page.getByRole("alert").filter({ hasText: "incorrect" })).toBeVisible();
    await expect(page.getByText("Verification complete.")).toBeVisible();
  }
});

test("the check fits a phone, a tablet and a desktop in both themes, and only its pages allow Cloudflare", async ({ page }) => {
  await cloudflare(page, ["person"]);
  for (const [name, width, height] of [["phone", 360, 780], ["tablet", 820, 1180], ["desktop", 1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ["dark", "light"]) {
      await open(page, `${SITE}/register`);
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await expect(page.getByText("Verification complete.")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${theme}`).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `${SHOTS}/register-${name}-${theme}.png`, animations: "disabled" });
    }
  }
  const policy = async (address: string) => (await page.request.get(address, { maxRedirects: 0 })).headers()["content-security-policy"];
  expect(await policy(`${SITE}/login`)).toContain("frame-src https://challenges.cloudflare.com;");
  expect(await policy(`${SITE}/settings`)).not.toContain("cloudflare");
});

test("switched off, nothing is asked for and Cloudflare is not contacted", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => /^https?:/.test(r.url()) && new URL(r.url()).hostname !== "localhost" && outside.push(r.url()));
  const answer = await page.request.get("/register");
  expect(answer.headers()["content-security-policy"]).toContain("frame-src 'none'");
  await open(page, "/register");
  await expect(button(page, "Create account")).toBeEnabled();
  await expect(page.getByText(/verification/i)).toHaveCount(0);
  expect(outside).toEqual([]);
});
