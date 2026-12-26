import { describe, expect, test } from "vitest";
import { isOwnServer, listeners, verdict } from "../../scripts/start-local.mjs";

/* P2K.6: the launcher starts one TradeAxis and leaves every other program alone. */
describe("local launcher", () => {
  const page = (build: string) => `<html><head><title>TradeAxis</title></head><body>${build}</body></html>`;
  test("starts only on a free port", () => {
    const at = (listening: boolean, html: string | null) => verdict({ listening, html, buildId: "new-build" });
    expect([at(false, null), at(true, page("new-build")), at(true, page("old-build")), at(true, null), at(true, "<title>Another app</title>")]).toEqual(["free", "same", "older", "foreign", "foreign"]);
  });
  test("finds only the processes that listen on exactly this port", () => {
    const netstat = ["  TCP    0.0.0.0:3000   0.0.0.0:0   LISTENING   11", "  TCP    [::]:3000   [::]:0   LISTENING   11", "  TCP    127.0.0.1:13000   0.0.0.0:0   LISTENING   12", "  TCP    127.0.0.1:50000   127.0.0.1:3000   ESTABLISHED   13"].join("\r\n");
    expect(listeners(netstat, 3000)).toEqual([11]);
  });
  test("offers to stop nothing but a Next.js server and an earlier launcher", () => {
    expect(isOwnServer("node scripts\\start-local.mjs --env x")).toBe(true);
    expect(isOwnServer('"C:\\Program Files\\nodejs\\node.exe" --env-file=C:\\x\\.env.local node_modules/next/dist/bin/next start -p 3000')).toBe(true);
    for (const other of ["", "C:\\nginx\\nginx.exe", '"C:\\Program Files\\nodejs\\node.exe" server.js', "node node_modules/next/dist/bin/next dev"]) expect(isOwnServer(other), other).toBe(false);
  });
});
