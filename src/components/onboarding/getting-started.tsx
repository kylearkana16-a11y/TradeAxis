"use client";

import { ChevronRight, Circle, X } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ProgressBar, SuccessCheck } from "@/components/ui/motion";
import { guideSteps } from "@/lib/onboarding";
import { markGuide, showGuide, useMe } from "@/state/me-store";
import { toast } from "@/state/toasts";
import { useWorkspace } from "@/state/workspace-store";

/** The getting-started guide on the Overview. Hidden for good with its close button; Settings, Workspace preferences brings it back. */
export function GettingStarted() {
  const me = useMe();
  const { accounts, trades } = useWorkspace();
  if (!me.ready || me.guideHidden) return null;
  const steps = guideSteps(me, { accounts, trades });
  const done = steps.filter((s) => s.done).length;
  async function hide() {
    const result = await showGuide(false);
    toast(result.ok ? "Guide hidden. Settings brings it back." : result.error, result.ok ? "info" : "error");
  }
  return (
    <Card className="panel guide mb-4" role="region" aria-label="Getting started" data-testid="getting-started">
      <div className="guide-head">
        <div className="min-w-0">
          <h2>{done === steps.length ? "You are all set" : "Getting started"}</h2>
          <p>{`${done} of ${steps.length} done`}</p>
        </div>
        <Button variant="ghost" size="iconSmall" aria-label="Hide getting started" title="Hide" onClick={hide}><X aria-hidden="true" /></Button>
      </div>
      <ProgressBar label="Getting started" value={done} total={steps.length} />
      <ol className="guide-steps">
        {steps.map((step) => (
          <li key={step.id} data-done={step.done || undefined}>
            <Link href={step.href} onClick={() => step.id === "explore" && markGuide("explore")}>
              {step.done ? <SuccessCheck size={18} /> : <Circle aria-hidden="true" />}
              <span>{step.title}</span>
              <span className="sr-only">{step.done ? ": done" : ": not done yet"}</span>
              <ChevronRight aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>
      <p className="guide-note">Short video tutorials will appear here later.</p>
    </Card>
  );
}
