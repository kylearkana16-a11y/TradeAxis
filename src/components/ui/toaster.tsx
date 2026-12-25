"use client";

import { CircleAlert, Info, X } from "lucide-react";
import { dismissToast, useToasts } from "@/state/toasts";
import { Button } from "./button";
import { SuccessCheck } from "./motion";

export function Toaster() {
  const toasts = useToasts();
  return (
    <div className="toasts" aria-live="polite" aria-label="Notifications" data-testid="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast" data-tone={t.tone} data-leaving={t.leaving}>
          {t.tone === "success" ? <SuccessCheck size={20} /> : t.tone === "error" ? <CircleAlert className="toast-icon error" size={18} aria-hidden="true" /> : <Info className="toast-icon info" size={18} aria-hidden="true" />}
          <span>{t.text}</span>
          <Button variant="ghost" size="iconSmall" aria-label="Dismiss notification" onClick={() => dismissToast(t.id)}><X aria-hidden="true" /></Button>
        </div>
      ))}
    </div>
  );
}
