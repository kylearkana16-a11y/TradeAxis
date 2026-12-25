import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { installerInfo } = await import("@/server/installer");

test("the installer's size and hash come from the file; a description of another file is refused", async () => {
  const folder = mkdtempSync(join(tmpdir(), "tradeaxis-installer-"));
  expect(await installerInfo(folder)).toBeNull();
  const body = Buffer.from("synthetic installer");
  const sha256 = createHash("sha256").update(body).digest("hex");
  const about = (value: unknown) => writeFileSync(join(folder, "TradeAxisConnectorSetup.json"), typeof value === "string" ? value : JSON.stringify(value));
  writeFileSync(join(folder, "TradeAxisConnectorSetup.exe"), body);
  about({ version: "1.1.1", bytes: 5, sha256 });
  expect(await installerInfo(folder)).toEqual({ version: "1.1.1", bytes: body.length, sha256 });
  about("not json at all");
  expect(await installerInfo(folder)).toBeNull();
  about({ version: "1.1.2, other", bytes: body.length, sha256 });
  expect(await installerInfo(folder)).toBeNull();
  about({ version: "1.1.2", bytes: body.length, sha256: "0".repeat(64) });
  expect(await installerInfo(folder)).toBeNull();
});
