import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILE = ".env.local";

/** The settings of this computer. Real environment variables win, as they do in Next.js. */
export function loadLocalEnv() {
  if (existsSync(FILE)) process.loadEnvFile(FILE);
}

/** Replaces or adds single lines of the ignored settings file and leaves the rest as it is. */
export function saveLocalEnv(values) {
  let text = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  for (const [name, value] of Object.entries(values)) {
    const line = `${name}=${value}`;
    const known = new RegExp(`^${name}=.*$`, "m");
    text = known.test(text) ? text.replace(known, () => line) : `${text.replace(/\n*$/, "\n")}${line}\n`;
  }
  writeFileSync(FILE, text, { mode: 0o600 });
}
