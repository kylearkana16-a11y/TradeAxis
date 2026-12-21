"use client";

import { usePathname, useSearchParams } from "next/navigation";

/** Reads view state from the URL and updates it in place, without a server round trip. */
export function useQueryState() {
  const params = useSearchParams();
  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""));
  };
  return [params, update] as const;
}

/**
 * Last part of the path, such as the day of a day page, changed in place without a server round trip. The server's value stands in for
 * one that is not valid.
 */
export function usePathValue(fromServer: string, isValid: (value: string) => unknown) {
  const last = usePathname().split("/").at(-1)!;
  // Counts from the address, not from the last drawn value, so that quick clicks add up.
  const update = (next: (current: string) => string) =>
    window.history.replaceState(null, "", window.location.pathname.replace(/[^/]+$/, next) + window.location.search);
  return [isValid(last) ? last : fromServer, update] as const;
}

/** Narrows an untrusted query value to one of the allowed options. */
export const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
