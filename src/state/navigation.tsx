"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, startTransition, useCallback, useContext, useEffect, useOptimistic, type ReactNode } from "react";

const PendingContext = createContext<string | null>(null);
const SectionContext = createContext<string | null>(null);
const NavigateContext = createContext<((href: string) => void) | null>(null);

const sectionOf = (href: string) => `/${href.split(/[/?]/)[1]}`;

/**
 * Knows which page is being opened. Next.js keeps the old page until the new one has arrived, and the shell needs to answer the click
 * before that. React drops the optimistic value in the same commit that shows the new page, so neither outlives the other.
 */
export function NavigationProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, setPending] = useOptimistic<string | null>(null);
  const navigate = useCallback(
    (href: string) => {
      cancelIntent();
      startTransition(() => {
        // Choosing the page that is already shown calls off a page that is still opening.
        setPending(href === window.location.pathname + window.location.search ? null : href);
        router.push(href);
      });
    },
    [router, setPending],
  );
  const section = pending === null || sectionOf(pending) === sectionOf(pathname) ? null : sectionOf(pending);
  return (
    <NavigateContext value={navigate}>
      <SectionContext value={section}>
        <PendingContext value={pending}>{children}</PendingContext>
      </SectionContext>
    </NavigateContext>
  );
}

/** Address being opened, or null once its page is shown. */
export const usePendingHref = () => useContext(PendingContext);

/** Section being opened, such as "/accounts", when it is another one. Opening a detail page inside a section does not redraw its reader. */
export const usePendingSection = () => useContext(SectionContext);

/** Opens a page with immediate feedback. Null outside the app shell, where links work on their own. */
export const useNavigate = () => useContext(NavigateContext);

/** Path of the page being opened, else of the page shown. */
export function useTargetPath() {
  const pathname = usePathname();
  return usePendingHref()?.split("?")[0] ?? pathname;
}

const PREPARE_AFTER_MS = 2000;

/**
 * Teaches Next.js the detail routes once per visit, after the page has loaded: about 1.6 KB each, without their scripts. Otherwise the
 * first page of each kind waits for two answers in a row, its route and then itself.
 */
export function usePreparedRoutes(routes: readonly string[]) {
  const router = useRouter();
  useEffect(() => {
    const id = window.setTimeout(() => routes.forEach((href) => router.prefetch(href)), PREPARE_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [router, routes]);
}

/** Long enough that a pointer crossing a table or a calendar asks for nothing. */
const DWELL_MS = 80;
let timer: number | undefined;
const cancelIntent = () => window.clearTimeout(timer);

/**
 * Handlers that prefetch a page once the pointer or the focus rests on its link. One timer serves the whole app, so at most one target is
 * waiting, and Next.js keeps what it has fetched, so the same page is not requested twice. The response holds the page's id and scripts and
 * no records: those are read from the workspace when the page is drawn, so a prefetched page cannot show old figures.
 */
export function useIntent() {
  const router = useRouter();
  return useCallback(
    (href: () => string) => {
      const start = () => {
        cancelIntent();
        timer = window.setTimeout(() => router.prefetch(href(), { kind: "full" }), DWELL_MS);
      };
      return { onPointerEnter: start, onPointerLeave: cancelIntent, onFocus: start, onBlur: cancelIntent };
    },
    [router],
  );
}
export type IntentProps = ReturnType<ReturnType<typeof useIntent>>;
