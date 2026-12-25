import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { isBuy, SideBadge } from "@/components/common/side-badge";
import { ProgressBar } from "@/components/ui/motion";
import { pageOf } from "@/lib/analytics/explorer";
import { liveChoice, liveChoices } from "@/lib/connector/live-choice";
import type { Account } from "@/lib/domain/types";
import { pageButtons } from "@/lib/pages";

describe("trading direction", () => {
  test.each(["Buy", "buy", "buy_limit", "buy_stop_limit", "Long"])("%s is a buy: green, with its word and an arrow", (side) => {
    const html = renderToStaticMarkup(createElement(SideBadge, { side }));
    expect(isBuy(side)).toBe(true);
    expect(html).toContain('data-side="buy"');
    expect(html).toContain("side-badge buy");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
  test.each(["Sell", "sell", "sell_stop", "Short"])("%s is a sell: red", (side) => {
    expect(isBuy(side)).toBe(false);
    expect(renderToStaticMarkup(createElement(SideBadge, { side }))).toContain('data-side="sell"');
  });
  test("the badge reads as words", () => expect(renderToStaticMarkup(createElement(SideBadge, { side: "buy_limit" }))).toMatch(/Buy limit<\/span>/));
});

describe("numbered pages", () => {
  test("28 positions by 5 give six pages", () => {
    const rows = Array.from({ length: 28 }, (_, i) => i + 1);
    expect(pageOf(rows, 0, 5)).toMatchObject({ rows: [1, 2, 3, 4, 5], from: 1, to: 5, pages: 6 });
    expect(pageButtons(0, 6)).toHaveLength(6);
  });
  test("a page that no longer exists becomes the last one", () => expect(pageOf([1, 2, 3, 4, 5, 6], 5, 5)).toMatchObject({ page: 1, rows: [6] }));
  test("the current page is always among the buttons", () => {
    for (let page = 0; page < 12; page++) expect(pageButtons(page, 12)).toContain(page);
  });
});

describe("account of the live section on Overview", () => {
  const account = (id: string, state = "connected") => ({ id, connection: { sync: { state } } }) as unknown as Account;
  test("only accounts of the filtered list with a connector are offered", () => {
    expect(liveChoices([account("a"), account("b", "not_connected"), { id: "c" } as Account]).map((a) => a.id)).toEqual(["a"]);
  });
  test("the chosen account stays; one outside the filter is replaced, never merged", () => {
    const list = [account("a"), account("b")];
    expect(liveChoice(list, "b")?.id).toBe("b");
    expect(liveChoice([account("a")], "b")?.id).toBe("a");
    expect(liveChoice([], "b")).toBeUndefined();
  });
});

describe("motion", () => {
  const css = readFileSync("src/app/motion.css", "utf8").replace(/\r/g, "");
  test("every animation and transition is inside the no-preference block", () => {
    const start = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    const end = css.indexOf("/* Reduced motion:");
    expect(start).toBeGreaterThan(0);
    expect(css.slice(0, start) + css.slice(end, css.indexOf("@keyframes"))).not.toMatch(/^\s*(animation|transition):/m);
  });
  test("durations stay in the approved ranges", () => {
    const ms = (name: string) => Number(new RegExp(`--t-${name}: (\\d+)ms`).exec(css)?.[1]);
    const ranges = { press: [80, 120], hover: [120, 180], drop: [150, 200], modal: [200, 250], page: [150, 250], chart: [300, 500], success: [400, 700] } as const;
    for (const [name, [low, high]] of Object.entries(ranges)) {
      expect(ms(name), name).toBeGreaterThanOrEqual(low);
      expect(ms(name), name).toBeLessThanOrEqual(high);
    }
  });
  test("progress has a value only when it is known", () => {
    expect(renderToStaticMarkup(createElement(ProgressBar, { label: "Sync" }))).not.toContain("aria-valuenow");
    expect(renderToStaticMarkup(createElement(ProgressBar, { label: "Sync", value: 1, total: 3 }))).toContain('aria-valuenow="1"');
  });
});
