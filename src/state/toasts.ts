import { useSyncExternalStore } from "react";

export type ToastTone = "success" | "error" | "info";
export interface Toast { id: number; text: string; tone: ToastTone; leaving: boolean }

/** Short confirmations of a finished operation. A page's own message stays where it is; a toast is for results whose place left the screen. */
let toasts: readonly Toast[] = [];
let next = 1;
const listeners = new Set<() => void>();
const set = (value: readonly Toast[]) => {
  toasts = value;
  listeners.forEach((l) => l());
};
const SHOWN_MS = { success: 3500, info: 4000, error: 7000 } as const;
const LEAVE_MS = 180;

export function dismissToast(id: number) {
  set(toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
  setTimeout(() => set(toasts.filter((t) => t.id !== id)), LEAVE_MS);
}

export function toast(text: string, tone: ToastTone = "success") {
  const id = next++;
  // At most three at once; the same words are not stacked.
  set([...toasts.filter((t) => t.text !== text).slice(-2), { id, text, tone, leaving: false }]);
  setTimeout(() => dismissToast(id), SHOWN_MS[tone]);
}

const none: readonly Toast[] = [];
export const useToasts = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => toasts,
    () => none,
  );
