import { describe, expect, test, vi } from "vitest";
import { freeMb, usedMb, waitText } from "@/lib/usage";
import { RecordError, sqlState } from "@/server/dal/core";
import { RULES, ruleOf } from "@/server/rate-limit";

describe("usage figures", () => {
  test("space in use is rounded up and free space down", () => {
    expect([usedMb(0), usedMb(1), usedMb(1048576), usedMb(104857600)]).toEqual(["0 MB", "0.1 MB", "1 MB", "100 MB"]);
    expect([freeMb(-5), freeMb(1048575), freeMb(104857600)]).toEqual(["0 MB", "0.9 MB", "100 MB"]);
    expect([waitText(0), waitText(59), waitText(61), waitText(600)]).toEqual(["Wait 1 seconds", "Wait 59 seconds", "Wait 2 minutes", "Wait 10 minutes"]);
  });
});

describe("limits", () => {
  test("a connector's normal use stays far below its limits, leases included", () => {
    // Live figures at most one a second, saved messages about 20 a minute.
    expect(RULES.live.limit - 10 * RULES.live.lease).toBeGreaterThan(3 * 60);
    expect(RULES.sync.limit - 10 * RULES.sync.lease).toBeGreaterThan(3 * 20);
  });
  test("a configured limit replaces the number only when it is valid", () => {
    vi.stubEnv("TRADEAXIS_RATE_LIMITS", '{"sync": 20, "live": 0, "import": 1.5}');
    expect(ruleOf("sync")).toEqual({ limit: 20, seconds: 60, lease: 4 });
    expect(ruleOf("live")).toEqual(RULES.live);
    expect(ruleOf("import")).toEqual(RULES.import);
    vi.stubEnv("TRADEAXIS_RATE_LIMITS", "not json");
    expect(ruleOf("sync")).toEqual(RULES.sync);
    vi.unstubAllEnvs();
  });
});

test("the database's own code is found inside Prisma's error, and Prisma's code is not taken for one", () => {
  expect(sqlState({ code: "P2039", meta: { driverAdapterError: { cause: { originalCode: "TX001" } } } })).toBe("TX001");
  expect(sqlState({ code: "42501" })).toBe("42501");
  expect(sqlState({ code: "P2002" })).toBeUndefined();
  expect(new RecordError("limited", "x", 5).retryAfter).toBe(5);
});
