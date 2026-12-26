/**
 * P2K.6: the Content Security Policy of every answer, set in `src/proxy.ts`. Rules and reasons: docs/backend/security.md, "Browser protection".
 *
 * A personal build runs only scripts that carry the nonce of this very answer, and what those load (`strict-dynamic`). The demo's pages are
 * built once and cannot carry a nonce; it has no sign-in and no private record, so there inline scripts stay allowed.
 */
export interface PolicyInput {
  /** Fresh for every answer. Missing for the demo. */
  nonce?: string;
  /** Private images come straight from Storage by a short-lived address. */
  storage?: string;
  /** The bot check is asked for on this page. */
  turnstile?: boolean;
  /** Served over https: nothing may be loaded without it. */
  https?: boolean;
  /** `next dev` evaluates code for its overlay. */
  development?: boolean;
}

export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

export function contentSecurityPolicy({ nonce, storage, turnstile, https, development }: PolicyInput): string {
  const evaluate = development ? " 'unsafe-eval'" : "";
  return [
    "default-src 'self'",
    nonce ? `script-src 'nonce-${nonce}' 'strict-dynamic'${evaluate}` : `script-src 'self' 'unsafe-inline'${evaluate}`,
    "script-src-attr 'none'",
    // Charts, menus and the report window set styles in the markup. Styles run no code, and the lines below leave them nowhere to send data.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storage ? ` ${storage}` : ""}`,
    "font-src 'self' data:",
    `connect-src 'self'${development ? " ws:" : ""}`,
    `frame-src ${turnstile ? TURNSTILE_ORIGIN : "'none'"}`,
    "worker-src 'none'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

/** For answers that are data, never a page. */
export const DATA_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The same for every answer, static files included (`next.config.ts`). */
export const staticHeaders = (https: boolean) => [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Emailed links carry a one-time code in the address. No other site may see it.
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "accelerometer=(), autoplay=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  // One year. `includeSubDomains` and preloading wait until the domain is chosen: both also bind every other site under it.
  ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
];
