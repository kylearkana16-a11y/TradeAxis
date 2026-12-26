import "server-only";
import type { NextRequest } from "next/server";
import { LOOPBACK, readServerEnv } from "./env";

/**
 * P2K.6: true only for a request that a page of this site sent. Every browser names the origin of a POST, so one without is refused. The
 * expected origin is the configured address, never the Host header, which a visitor can choose; on this computer any port of its own counts.
 */
export function fromOwnPage(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin === readServerEnv().appUrl || (LOOPBACK.includes(request.nextUrl.hostname) && origin === request.nextUrl.origin);
}

/** A read of the user's data that another site started. Browsers that do not say are left to the session cookie's own rule. */
export function fromOtherSite(request: NextRequest): boolean {
  const site = request.headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}
