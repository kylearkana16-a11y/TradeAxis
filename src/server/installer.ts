import "server-only";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

/** The Windows installer this server really offers. Size and SHA-256 come from the file itself, the version from the build that made it. */
export interface InstallerInfo {
  version: string;
  bytes: number;
  sha256: string;
}

let known: { key: string; info: InstallerInfo | null } | null = null;

/**
 * Null when the file is not on this server, or is not the file its build description (written by connector-desktop/build/build.ps1) names:
 * the page then shows no version at all rather than a wrong one. The hash is computed once per file.
 */
export async function installerInfo(folder = join(/* turbopackIgnore: true */ process.cwd(), "public", "connector")): Promise<InstallerInfo | null> {
  try {
    const exe = join(folder, "TradeAxisConnectorSetup.exe");
    const about = join(folder, "TradeAxisConnectorSetup.json");
    const [file, note] = await Promise.all([stat(exe), stat(about)]);
    const key = [exe, file.size, file.mtimeMs, note.mtimeMs].join("|");
    if (known?.key === key) return known.info;
    const build = JSON.parse(await readFile(about, "utf8")) as Partial<InstallerInfo>;
    const sha256 = createHash("sha256").update(await readFile(exe)).digest("hex");
    const valid = build.sha256 === sha256 && typeof build.version === "string" && /^\d+\.\d+\.\d+$/.test(build.version);
    known = { key, info: valid ? { version: build.version!, bytes: file.size, sha256 } : null };
    return known.info;
  } catch {
    return null;
  }
}
