import { useRef } from "react";

/**
 * Returns focus to the control that opened a dialog. Radix does this only for its own trigger, and these dialogs are opened
 * through state.
 */
export function useReturnFocus() {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => {
      opener.current = document.activeElement;
    },
    onCloseAutoFocus: () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    },
  };
}
