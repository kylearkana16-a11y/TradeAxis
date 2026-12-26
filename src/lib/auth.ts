export const CODE_LENGTH = 6;
export const MIN_PASSWORD = 12;
/** Supabase accepts one message per address and minute. */
export const RESEND_SECONDS = 60;

/** Digits of a typed or pasted code, such as "123 456". */
export const cleanCode = (value: string) => value.replace(/\D/g, "").slice(0, CODE_LENGTH);

/** Long passwords that are guessed first. Compared without case, spaces and the digits or marks at either end. */
const COMMON = /^(password|passw0rd|qwerty(uiop)?|asdfghjkl?|zxcvbnm|letmein|iloveyou|welcome|administrator|admin|tradeaxis|metatrader|trading|forex|bitcoin|changeme|secret)+$/;
const RUNS = "01234567890123456789 abcdefghijklmnopqrstuvwxyz qwertyuiopasdfghjklzxcvbnm 98765432109876543210";

/** Length counts most (NIST SP 800-63B): no rule about character kinds, but nothing a guesser tries first. */
export function passwordError(password: string, repeated: string, email = ""): string {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  const plain = password.toLowerCase().replace(/\s/g, "");
  const name = email.split("@")[0].toLowerCase();
  if (new Set(plain).size < 5 || RUNS.includes(plain) || COMMON.test(plain.replace(/^[\d\W_]+|[\d\W_]+$/g, ""))) return "This password is easy to guess. Try a few unrelated words.";
  if (name.length >= 4 && plain.replace(name, "").length < 6 && plain.includes(name)) return "Do not build the password from your email address.";
  return password === repeated ? "" : "The passwords do not match.";
}

/** Why an emailed link did not work. None of these depends on whether an account exists. */
export const LINK_NOTICES: Record<string, string> = {
  link: "That link has expired or was already used. Ask for a new one and open the newest email.",
  confirmed: "Your email address is confirmed, but the password was not saved. Ask for a link here to choose it.",
  browser:
    "That link was opened in a different browser from the one that asked for it, or was already used. Ask for a new one here, then open it in this same browser on this computer.",
};

/** `code` is Supabase's error code; it is missing when the link brought no code at all. */
export const linkProblem = (code: string | undefined) =>
  code === "pkce_code_verifier_not_found" || code === "bad_code_verifier" ? "browser" : "link";

/** Pages a visitor without a session may open. Everything else needs one. */
/** P2J connector endpoints: authorized by their own pairing code or device token, never by a session (docs/backend/security.md). */
export const isConnectorPath = (path: string) => path.startsWith("/api/connector/");

/**
 * P2J-R: the only page sign-in returns to: TradeAxis Connector's authorization page on this site, with its own query. Any other value is
 * ignored (no open redirect): sign-in then goes to the Overview as before.
 */
export function safeReturn(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 9000) return null;
  return /^\/connector\/authorize\?[A-Za-z0-9_\-=&%.]*$/.test(value) ? value : null;
}

export const isPublicPath = (path: string) =>
  ["/login", "/login/code", "/forgot-password", "/register", "/auth/callback", "/auth/recovery", "/auth/confirm"].includes(path);

/** P2K.5: what an emailed link asks for, and the shape of its one-time token. */
export const LINK_TYPES = ["signup", "recovery", "email"] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export function emailedLink(type: unknown, token: unknown): { type: LinkType; token: string } | null {
  return LINK_TYPES.includes(type as LinkType) && typeof token === "string" && /^[A-Za-z0-9_-]{16,160}$/.test(token) ? { type: type as LinkType, token } : null;
}
/** Where a link that no longer works leads: the page that sends a new one. */
export const LINK_RETRY: Record<LinkType, string> = { signup: "/register", recovery: "/forgot-password", email: "/login" };

export const isEmail = (value: string) => value.length <= 254 && /^[^\s@<>"(),:;\\[\]]{1,64}@[^\s@<>"(),:;\\[\]]+\.[^\s@.]{2,}$/.test(value);
