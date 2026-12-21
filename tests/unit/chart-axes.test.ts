import { describe, expect, it } from "vitest";
import { usdTicks } from "@/components/charts/axes";

describe("usdTicks", () => {
  it("uses round, evenly spaced ticks that include zero and cover every value", () => {
    expect(usdTicks([0, 997.04])).toEqual([0, 200, 400, 600, 800, 1000]);
    expect(usdTicks([0, -846, 1503])).toEqual([-1000, -500, 0, 500, 1000, 1500, 2000]);
    expect(usdTicks([0, -399])).toEqual([-400, -300, -200, -100, 0]);
  });

  it("keeps a readable range for flat or tiny data", () => {
    expect(usdTicks([0])).toEqual([0, 20]);
    for (const value of [0.5, 12, 99.5, 12_345.67, -98_765]) {
      const ticks = usdTicks([0, value]);
      expect(ticks).toContain(0);
      expect(ticks[0]).toBeLessThanOrEqual(Math.min(0, value));
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(0, value));
    }
  });
});
