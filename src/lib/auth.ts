export const CODE_LENGTH = 6;
export const MIN_PASSWORD = 12;
/** Supabase accepts one message per address and minute. */
export const RESEND_SECONDS = 60;

/** Digits of a typed or pasted code, such as "123 456". */
export const cleanCode = (value: string) => value.replace(/\D/g, "").slice(0, CODE_LENGTH);

export function passwordError(password: string, repeated: string): string {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (new TextEncoder().encode(password).length > 72) return "Use at most 72 characters.";
  return password === repeated ? "" : "The passwords do not match.";
}

/** Why an emailed link did not work. None of these depends on whether an account exists. */
export const LINK_NOTICES: Record<string, string> = {
  link: "That link has expired or was already used. Ask for a new one and open the newest email.",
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
  ["/login", "/login/code", "/forgot-password", "/auth/callback", "/auth/recovery"].includes(path);
