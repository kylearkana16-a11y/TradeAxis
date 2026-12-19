"use client";

import { useSearchParams } from "next/navigation";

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

/** Narrows an untrusted query value to one of the allowed options. */
export const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
