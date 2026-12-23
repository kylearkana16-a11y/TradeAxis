/** The only remote project. It will hold the owner's personal records. */
export const OFFICIAL_PROJECT = "srrkstlurqsajqsikcwm";

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
/** Everything else, such as `migrate reset`, `migrate dev` and `db push`, can drop or rewrite tables. */
const SAFE_REMOTE = ["migrate deploy", "migrate status"];

/** Never `new URL(value)` on a raw setting: Node's ERR_INVALID_URL carries the input, password included (P2G-R-S). */
function parse(value: string): URL {
  if (!URL.canParse(value)) throw new Error("DIRECT_URL is not a valid URL. See .env.example.");
  return new URL(value);
}

export const isLoopback = (url: string) => LOOPBACK.includes(parse(url).hostname);

/** Returns the direct URL for the Prisma CLI, or throws when the command could harm a remote database. */
export function migrationUrl(value: string, args: readonly string[]): string {
  const url = parse(value);
  // Prisma keeps its history table here too. In `public` the Supabase Data API could expose it.
  url.searchParams.set("schema", "app");
  if (isLoopback(value)) return url.href;
  const command = args.filter((arg) => !arg.startsWith("-")).slice(0, 2).join(" ");
  if (!SAFE_REMOTE.includes(command)) throw new Error(`"prisma ${command}" is only allowed on a local database.`);
  if (!`${url.hostname} ${url.username}`.includes(OFFICIAL_PROJECT)) throw new Error("DIRECT_URL is not the official TradeAxis project.");
  if (url.port === "6543") throw new Error("Migrations need the direct or session connection (port 5432), not the transaction pooler.");
  return url.href;
}
