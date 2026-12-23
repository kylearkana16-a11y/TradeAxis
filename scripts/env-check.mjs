// Shows which settings .env.local holds, without their secret values. The only sanctioned way to inspect it (P2G-R-S):
// never grep, cat or cut the file itself. Usage: npm run env:check [file]
import { existsSync, readFileSync } from "node:fs";
import { describeEnv, exitWithRedactedError } from "./redact.mjs";

try {
  const file = process.argv[2] ?? ".env.local";
  if (!existsSync(file)) throw new Error(`${file} does not exist.`);
  for (const line of describeEnv(readFileSync(file, "utf8"))) console.log(line);
} catch (error) {
  exitWithRedactedError(error);
}
