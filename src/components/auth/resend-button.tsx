"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { RESEND_SECONDS } from "@/lib/auth";

/** Submits its form again once Supabase would accept another message. */
export function ResendButton({ sentAt, pending, waiting }: { sentAt: number; pending: boolean; waiting?: boolean }) {
  const [now, setNow] = useState(sentAt);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.min(RESEND_SECONDS, Math.ceil((sentAt - now) / 1000) + RESEND_SECONDS);
  return (
    <Button type="submit" className="w-full" busy={pending} disabled={left > 0 || waiting}>
      {pending ? "Sending…" : left > 0 ? `Send again in ${left} s` : "Send again"}
    </Button>
  );
}

export const SENT_NOTICE =
  "Request received. If this address has an account, a message should arrive within a few minutes. Check spam too. Only a few messages an hour can be sent: if nothing arrives, wait an hour before asking again. The newest email you have works for an hour, in this browser.";
