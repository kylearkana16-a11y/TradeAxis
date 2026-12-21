"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { RESEND_SECONDS } from "@/lib/auth";

/** Submits its form again once Supabase would accept another message. */
export function ResendButton({ sentAt, pending }: { sentAt: number; pending: boolean }) {
  const [now, setNow] = useState(sentAt);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.min(RESEND_SECONDS, Math.ceil((sentAt - now) / 1000) + RESEND_SECONDS);
  return (
    <Button type="submit" className="w-full" disabled={pending || left > 0}>
      {pending ? "Sending…" : left > 0 ? `Send again in ${left} s` : "Send again"}
    </Button>
  );
}

export const SENT_NOTICE =
  "If this address has an account, a message is on its way. Check spam too. Only a few messages can be sent each hour, so wait before asking again.";
