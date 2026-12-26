"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { TURNSTILE_ORIGIN } from "@/lib/security-headers";
import { BOT_FIELD, type BotAction } from "@/lib/turnstile";

interface Turnstile {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
  remove(id: string): void;
}
const api = () => (window as { turnstile?: Turnstile }).turnstile;

let loading: Promise<Turnstile> | null = null;
/** Loaded only on a page that asks for the check. A failed load can be tried again. */
function load(): Promise<Turnstile> {
  const ready = api();
  if (ready) return Promise.resolve(ready);
  return (loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;
    const failed = () => {
      loading = null;
      script.remove();
      reject(new Error("bot check not loaded"));
    };
    script.onload = () => (api() ? resolve(api()!) : failed());
    script.onerror = failed;
    document.head.append(script);
  }));
}

type State = "working" | "passed" | "interactive" | "expired" | "failed";
const WORDS: Record<State, string> = {
  working: "Checking that you are a person…",
  passed: "Verification complete.",
  interactive: "Confirm that you are a person in the box above.",
  expired: "The verification expired. A new one is starting…",
  failed: "The verification could not be completed. Check your connection or content blocker, then try again.",
};

/**
 * The bot check of one form. `answer` is the form's latest answer: a token works once, so each answer starts a new check. Without a site key
 * nothing is shown, loaded or waited for.
 */
export function useBotCheck(siteKey: string | undefined, action: BotAction, answer: unknown): { check: ReactNode; waiting: boolean } {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const [state, setState] = useState<State>("working");
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!siteKey) return;
    let live = true;
    const become = (next: State, value = "") => {
      if (!live) return;
      setToken(value);
      setState(next);
    };
    load().then(
      (turnstile) => {
        if (!live || !box.current) return;
        widget.current = turnstile.render(box.current, {
          sitekey: siteKey,
          action,
          size: "flexible",
          theme: document.documentElement.dataset.theme === "light" ? "light" : "dark",
          "response-field": false,
          callback: (value: string) => become("passed", value),
          "before-interactive-callback": () => become("interactive"),
          "expired-callback": () => become("expired"),
          "timeout-callback": () => become("expired"),
          "error-callback": () => {
            become("failed");
            return true;
          },
        });
      },
      () => become("failed"),
    );
    return () => {
      live = false;
      if (widget.current) api()?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, action, round]);

  const seen = useRef(answer);
  useEffect(() => {
    if (seen.current === answer) return;
    seen.current = answer;
    if (!widget.current) return;
    setToken("");
    setState("working");
    api()?.reset(widget.current);
  }, [answer]);

  if (!siteKey) return { check: null, waiting: false };
  return {
    waiting: !token,
    check: (
      <div className="grid gap-2">
        <div ref={box} key={round} />
        <input type="hidden" name={BOT_FIELD} value={token} readOnly />
        <p role="status" className="text-[13px] text-muted-foreground">
          {WORDS[state]}
        </p>
        {state === "failed" && (
          <Button
            size="small"
            className="justify-self-start"
            onClick={() => {
              setState("working");
              setRound((n) => n + 1);
            }}
          >
            Try the verification again
          </Button>
        )}
      </div>
    ),
  };
}
