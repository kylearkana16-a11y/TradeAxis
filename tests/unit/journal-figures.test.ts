import { describe, expect, test } from "vitest";
import { realizedR, summarizeR } from "@/lib/finance/r-multiple";
import { achievedRr, riskPercent, tradeOutcome } from "@/lib/trades/journal-figures";

/** The owner's P2F-R examples: realized R = net realized P&L ÷ original monetary risk. */
describe("journal risk and R", () => {
  test.each([
    [50, 150, 3],
    [50, 300, 6],
    [50, -50, -1],
    [50, -25, -0.5],
    [50, -75, -1.5],
    [50, 0, 0],
  ])("risk $%d, P&L %d = %dR", (initialRisk, net, r) => {
    expect(realizedR({ net, initialRisk })).toBe(r);
  });

  test("a missing original risk is N/A: never inferred from the result, never -1R for a loss", () => {
    for (const initialRisk of [null, undefined, 0]) {
      expect(realizedR({ net: -50, initialRisk })).toBeNull();
      expect(achievedRr({ net: 150, initialRisk })).toBeNull();
    }
    const trades = [
      { net: 150, initialRisk: 50 },
      { net: -40, initialRisk: null },
    ] as unknown as Parameters<typeof summarizeR>[0];
    expect(summarizeR(trades)).toMatchObject({ total: 3, covered: 1, count: 2 });
  });

  test("achieved RR is the reward of a winner per 1 of risk; a loss or break-even achieved none", () => {
    expect(achievedRr({ net: 150, initialRisk: 50 })).toBe(3);
    expect(achievedRr({ net: -50, initialRisk: 50 })).toBeNull();
    expect(achievedRr({ net: 0, initialRisk: 50 })).toBeNull();
  });

  test("risk percentage needs both the risk and the account size", () => {
    expect(riskPercent({ initialRisk: 50 }, { size: 10_000 })).toBe(0.5);
    expect(riskPercent({ initialRisk: null }, { size: 10_000 })).toBeNull();
    expect(riskPercent({ initialRisk: 50 }, { size: null })).toBeNull();
  });

  test("outcome follows the sign of the net result", () => {
    expect([150, -0.01, 0].map(tradeOutcome)).toEqual(["Win", "Loss", "Break-even"]);
  });
});
