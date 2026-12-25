"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** P2J-R2 motion components. Timings and the reduced-motion rules are in src/app/motion.css; these use the same ones from script. */
export const prefersReducedMotion = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Fades an element in again whenever `key` changes (another page, month, filter or tab). The element stays, so nothing is rebuilt. */
export function useFadeOn<T extends Element>(key: unknown, { duration = 200, from = 0.2 }: { duration?: number; from?: number } = {}) {
  const ref = useRef<T>(null);
  const last = useRef(key);
  useEffect(() => {
    if (last.current === key) return;
    last.current = key;
    if (!prefersReducedMotion()) ref.current?.animate([{ opacity: from }, { opacity: 1 }], { duration, easing: "ease-out" });
  }, [key, duration, from]);
  return ref;
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return <span className={cn("spinner", className)} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

/** A share that is really known, or an indeterminate bar when it is not. */
export function ProgressBar({ value, total, label }: { value?: number; total?: number; label: string }) {
  const share = value === undefined || !total ? null : Math.min(1, Math.max(0, value / total));
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      data-done={share === 1}
      {...(share !== null && { "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": value })}
    >
      <span style={share === null ? undefined : { transform: `scaleX(${share})` }} />
    </div>
  );
}

/** The circular check of a confirmed result. Decorative: the words next to it say the same. */
export function SuccessCheck({ size = 18 }: { size?: number }) {
  return (
    <svg className="success-check" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" pathLength={1} />
      <path d="M7.5 12.3l3 3 6-6.3" pathLength={1} />
    </svg>
  );
}

/**
 * A live figure. When MT5 reports another value, its background shows for a moment that it changed: green or red for a result (`result`),
 * neutral for a price or a balance. The number itself is replaced at once; no value in between is ever shown.
 */
export function LiveValue({ value, result = false, children }: { value: string | number | null | undefined; result?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(value);
  useEffect(() => {
    const before = last.current;
    last.current = value;
    if (before === value || before == null || value == null || prefersReducedMotion()) return;
    const up = Number(value) > Number(before);
    const color = result ? (up ? "var(--greenBg)" : "var(--redBg)") : "var(--sideActive)";
    ref.current?.animate([{ backgroundColor: color }, { backgroundColor: color, offset: 0.3 }, { backgroundColor: "transparent" }], { duration: 700, easing: "ease-out" });
  }, [value, result]);
  return <span ref={ref} className="live-value">{children}</span>;
}
