"use client";

import { Dialog as DialogPrimitive } from "radix-ui";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Glyph } from "./glyph";
import { prefersReducedMotion } from "./motion";
import { useReturnFocus } from "./use-return-focus";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

/** Right-hand detail drawer. */
export function DrawerDialog({ open, onClose, title, children }: DialogProps) {
  const returnFocus = useReturnFocus();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="overlay open">
          <DialogPrimitive.Content className="drawer" aria-describedby={undefined} {...returnFocus}>
            <div className="drawer-head">
              <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close detail">
                  <Glyph char="✕" />
                </Button>
              </DialogPrimitive.Close>
            </div>
            {children}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

interface ModalProps { title: string; description?: string; onClose: () => void; children: ReactNode; className?: string; testId?: string }

/** Centered window for a guided task. A tall one scrolls inside its own overlay, so its close button and its actions are always reachable. */
export function ModalDialog({ title, description, onClose, children, className, testId }: ModalProps) {
  const returnFocus = useReturnFocus();
  const [open, setOpen] = useState(true);
  // The parent unmounts the window only after its closing animation; without one (reduced motion) at once.
  const leave = () => {
    setOpen(false);
    setTimeout(onClose, prefersReducedMotion() ? 0 : 190);
  };
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && leave()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="modal-overlay">
          <DialogPrimitive.Content className={cn("modal", className)} data-testid={testId} {...(description ? {} : { "aria-describedby": undefined })} {...returnFocus}>
            <div className="modal-head">
              <div className="min-w-0">
                <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
                {description && <DialogPrimitive.Description>{description}</DialogPrimitive.Description>}
              </div>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="iconSmall" aria-label="Close">
                  <Glyph char="✕" />
                </Button>
              </DialogPrimitive.Close>
            </div>
            {children}
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Full-screen image viewer. */
export function ImageDialog({ open, onClose, title, children }: DialogProps) {
  const returnFocus = useReturnFocus();
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content className="photo-view" aria-describedby={undefined} {...returnFocus}>
          <DialogPrimitive.Title className="sr-only">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close asChild>
            <Button>
              Close <Glyph char="✕" />
            </Button>
          </DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
