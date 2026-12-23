// Redaction for anything that may hold a credential: settings files, connection strings, error messages and command output.
// P2G-R-S: an ad-hoc filter once hid only names ending in KEY, SECRET or TOKEN, so database URLs passed through and part of a password
// was shown. The rule here is the reverse: a value is shown only when its name is on the PUBLIC list; everything else is hidden.

/** Settings whose values are public by design (they ship in the browser bundle or say nothing secret). */
export const PUBLIC_NAMES = new Set([
  "NEXT_PUBLIC_APP_MODE",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SITE_URL",
]);

const HIDDEN = "<hidden>";

/** A database address without its password and query: user, host, port and database only. */
export function describeUrl(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return "<not a valid URL>";
  const url = new URL(value);
  const user = url.username ? `${decodeURIComponent(url.username)}@` : "";
  const secret = url.password ? " (password hidden)" : "";
  return `${url.protocol}//${user}${url.host}${url.pathname === "/" ? "" : url.pathname}${secret}`;
}

/** Parses a URL from a setting without ever putting the value into an error: Node's own ERR_INVALID_URL carries the input. */
export function parseSecretUrl(name, value) {
  if (!value || !URL.canParse(value)) throw new Error(`${name} is missing or not a valid URL. See .env.example.`);
  return new URL(value);
}

/** One line per setting: its name and what may be shown of it. Never the value of a non-public setting. */
export function describeEnv(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) {
      out.push("<a line that is not NAME=value, hidden>");
      continue;
    }
    const [, name, rawValue] = match;
    const value = rawValue.replace(/^(["'])(.*)\1$/, "$2");
    if (!value) out.push(`${name}: empty`);
    else if (PUBLIC_NAMES.has(name)) out.push(`${name}: ${value}`);
    else if (/_URL$/.test(name) && /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) out.push(`${name}: ${describeUrl(value)}`);
    else out.push(`${name}: set, ${HIDDEN}`);
  }
  return out;
}

const SENSITIVE_NAME = /(PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIAL|_URL|DSN|CONNECTION)/i;

/** Masks credentials in free text, such as an error message or a line of command output. */
export function redactSecrets(text) {
  return String(text)
    // user:password@ in any URL, quoted or not. Greedy up to the last @, because an unencoded @ may sit inside the password.
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]+):[^\s"'`]*@/gi, `$1:${HIDDEN}@`)
    // NAME=value, NAME: value and "NAME": "value" for sensitive names, unless the name is public.
    .replace(/\b([A-Za-z_][A-Za-z0-9_]*)(["']?\s*[=:]\s*)(["']?)([^\s"',}]+)\3/g, (all, name, sep, quote) =>
      SENSITIVE_NAME.test(name) && !PUBLIC_NAMES.has(name) ? `${name}${sep}${quote}${HIDDEN}${quote}` : all,
    )
    // libpq keyword form: password=... inside a connection string.
    .replace(/\bpassword\s*=\s*('[^']*'|\S+)/gi, `password=${HIDDEN}`)
    // Supabase secret keys and JSON web tokens (service role keys are JWTs).
    .replace(/\bsb_secret_[A-Za-z0-9_-]+/g, `sb_secret_${HIDDEN}`)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, `<jwt ${HIDDEN}>`)
    // PEM private keys.
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, `<private key ${HIDDEN}>`);
}

/** For a script's top level: prints the error's message with credentials masked, never its raw fields, and exits with 1. */
export function exitWithRedactedError(error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${redactSecrets(message)}`);
  process.exit(1);
}
