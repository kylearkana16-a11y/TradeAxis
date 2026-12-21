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

/** Pages a visitor without a session may open. Everything else needs one. */
export const isPublicPath = (path: string) =>
  ["/login", "/login/code", "/forgot-password", "/auth/callback", "/auth/recovery"].includes(path);
