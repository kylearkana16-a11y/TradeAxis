"use client";

import { useState, type FormEvent } from "react";
import { DataTable, type Column } from "@/components/common/data-table";
import { accountOptions } from "@/components/common/filters";
import { Badge, Missing, PanelHead } from "@/components/common/primitives";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import type { BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, formText, TextField } from "@/components/ui/field";
import { Glyph } from "@/components/ui/glyph";
import { Checkbox } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  buildGoal, GOAL_KINDS, GOAL_STATUS, GOAL_TYPES, goalProgress, LOSS_BASIS, strategyScope, type GoalProgress, type GoalStatus,
} from "@/lib/analytics/goals";
import { DEMO_MONTH_END, DEMO_MONTH_START } from "@/lib/dates";
import type { Goal, GoalKind } from "@/lib/domain/types";
import { scopeLabel } from "@/lib/finance/scope";
import { formatNumber, formatPercent, formatR, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deleteGoal, newId, saveGoal, useWorkspace } from "@/state/workspace-store";

const TONES: Record<GoalStatus, BadgeTone> = {
  reached: "received",
  within: "received",
  progress: "info",
  missed: "neutral",
  breached: "breached",
  unavailable: "neutral",
};

const FORMATS: Record<string, (v: number) => string> = {
  usd: (v) => formatUsd(v),
  percent: (v) => formatPercent(v, 2),
  count: formatNumber,
  r: formatR,
};
const formatGoal = (kind: GoalKind, value: number) => FORMATS[GOAL_TYPES[kind].unit](value);

interface GoalFormProps {
  goal?: Goal;
  /** Preselected scope of a new goal. */
  scope: string;
  onDone: (notice: string) => void;
  onCancel: () => void;
}

function GoalForm({ goal, scope, onDone, onCancel }: GoalFormProps) {
  const { accounts, strategies } = useWorkspace();
  const [kind, setKind] = useState<GoalKind>(goal?.kind ?? "profit");
  const [error, setError] = useState("");

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const result = buildGoal(
      {
        kind,
        scope: text("goalScope"),
        target: text("goalTarget"),
        from: text("goalFrom"),
        to: text("goalTo"),
        lossBasis: text("goalBasis"),
        firmRule: form.has("goalFirmRule"),
      },
      accounts,
      strategies.map((s) => s.id),
      goal?.id ?? newId("goal"),
    );
    if ("error" in result) return setError(result.error);
    onDone(saveGoal(result.goal) ? "Goal saved." : "Goal saved for this session only; browser storage unavailable.");
  }

  return (
    <Card className="panel form-block page-panel">
      <h2>{goal ? "Edit goal" : "Add goal"}</h2>
      <p>Progress is calculated from your trades and records. Enter the limits from your own firm agreement; none are assumed.</p>
      <form onSubmit={submit} autoComplete="off">
        <div className="v7-form-grid">
          <Field label="Goal" htmlFor="goalKind" help={GOAL_TYPES[kind].help}>
            <NativeSelect id="goalKind" value={kind} options={GOAL_KINDS.map((value) => ({ value, label: GOAL_TYPES[value].label }))} onValueChange={(v) => setKind(v as GoalKind)} />
          </Field>
          <Field label="Applies to" htmlFor="goalScope">
            <NativeSelect
              id="goalScope"
              name="goalScope"
              defaultValue={goal?.scope ?? scope}
              options={[
                { value: "all", label: "Whole portfolio" },
                ...accountOptions(accounts),
                ...strategies.map((s) => ({ value: strategyScope(s.id), label: `Strategy · ${s.name}` })),
              ]}
            />
          </Field>
          <TextField id="goalTarget" label={`Target (${{ usd: "USD", percent: "%", count: "number", r: "R" }[GOAL_TYPES[kind].unit]})`} inputMode="decimal" defaultValue={goal && String(goal.target)} />
          {kind === "maxLoss" && (
            <Field label="Loss measured" htmlFor="goalBasis">
              <NativeSelect
                id="goalBasis"
                name="goalBasis"
                defaultValue={goal?.lossBasis ?? ""}
                options={[{ value: "", label: "Choose how your rule works" }, ...Object.entries(LOSS_BASIS).map(([value, label]) => ({ value, label }))]}
              />
            </Field>
          )}
          <TextField id="goalFrom" label="Start date" type="date" defaultValue={goal?.from ?? DEMO_MONTH_START} />
          <TextField id="goalTo" label="End date" type="date" defaultValue={goal?.to ?? DEMO_MONTH_END} />
        </div>
        <label className="switch my-3">
          <Checkbox name="goalFirmRule" defaultChecked={goal?.firmRule} />
          This is a rule of my prop firm for the chosen account
        </label>
        <div role="alert" className="text-xs text-negative">{error}</div>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" type="submit">Save goal</Button>
          <Button onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

type Row = Goal & { progress: GoalProgress };

function Progress({ goal }: { goal: Row }) {
  const { value, share, status, note } = goal.progress;
  if (value === null) return <Missing reason={note} />;
  const text = `${formatGoal(goal.kind, value)} of ${formatGoal(goal.kind, goal.target)}`;
  return (
    <div className="min-w-[180px]">
      <span>{text}</span>
      <div
        role="progressbar"
        aria-label={GOAL_TYPES[goal.kind].label}
        aria-valuenow={Math.round(share)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={text}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle"
      >
        <div className={cn("h-full rounded-full", status === "breached" ? "bg-negative" : "bg-accent")} style={{ width: `${share}%` }} />
      </div>
      {note && <span className="subcell">{note}</span>}
    </div>
  );
}

/** Goals of the portfolio, or of one account when `accountId` is set. */
export function GoalsSection({ accountId }: { accountId?: string }) {
  const workspace = useWorkspace();
  const { accounts, strategies } = workspace;
  const [editing, setEditing] = useState<Goal | "new" | null>(null);
  const [deleting, setDeleting] = useState<Goal | null>(null);
  const [notice, setNotice] = useState("");
  const rows: Row[] = workspace.goals.filter((g) => !accountId || g.scope === accountId).map((g) => ({ ...g, progress: goalProgress(g, workspace) }));
  const scopeName = (scope: string) => {
    const strategy = strategies.find((s) => strategyScope(s.id) === scope);
    return strategy ? `Strategy · ${strategy.name}` : scope === "all" ? "Whole portfolio" : scopeLabel(accounts, scope);
  };
  const columns: Column<Row>[] = [
    {
      header: "Goal",
      cell: (g) => (
        <>
          <strong>{GOAL_TYPES[g.kind].label}</strong>
          <span className="subcell">{[g.firmRule && "Prop firm rule", g.lossBasis && LOSS_BASIS[g.lossBasis]].filter(Boolean).join(" · ") || (GOAL_TYPES[g.kind].direction === "limit" ? "Personal limit" : "Personal goal")}</span>
        </>
      ),
    },
    { header: "Applies to", cell: (g) => scopeName(g.scope) },
    { header: "Period", cell: (g) => <span className="whitespace-nowrap">{`${g.from} – ${g.to}`}</span> },
    { header: "Progress", cell: (g) => <Progress goal={g} /> },
    { header: "Status", cell: (g) => <Badge label={GOAL_STATUS[g.progress.status]} tone={TONES[g.progress.status]} /> },
    {
      header: "Actions",
      cell: (g) => (
        <div className="flex gap-1">
          <Button size="small" variant="ghost" aria-label={`Edit ${GOAL_TYPES[g.kind].label}`} onClick={() => setEditing(g)}>Edit</Button>
          <Button size="small" variant="ghost" aria-label={`Delete ${GOAL_TYPES[g.kind].label}`} onClick={() => setDeleting(g)}>Delete</Button>
        </div>
      ),
    },
  ];
  return (
    <>
      <Card className="panel page-panel" data-testid="goals">
        <PanelHead title="Goals and limits" description="Closed trades and settled records only. A limit here does not stop a trade and is not your firm’s official count.">
          <Button variant="primary" onClick={() => { setNotice(""); setEditing("new"); }}>
            <Glyph char="+" /> Add goal
          </Button>
        </PanelHead>
        <div role="status" className={cn("px-5 text-xs text-muted-foreground", notice && "pb-3")}>{notice}</div>
        <DataTable columns={columns} rows={rows} rowKey={(g) => g.id} empty="No goals yet." />
      </Card>
      {editing && (
        <GoalForm
          key={editing === "new" ? "new" : editing.id}
          goal={editing === "new" ? undefined : editing}
          scope={accountId ?? "all"}
          onCancel={() => setEditing(null)}
          onDone={(text) => { setNotice(text); setEditing(null); }}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>Delete this goal?</AlertDialogTitle>
          <AlertDialogDescription>
            {deleting && `${GOAL_TYPES[deleting.kind].label} · ${formatGoal(deleting.kind, deleting.target)} · ${scopeName(deleting.scope)}. Trades and financial records are not affected.`}
          </AlertDialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button>Cancel</Button>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                setNotice(deleteGoal(deleting!.id) ? "Goal deleted." : "Goal deleted for this session only; browser storage unavailable.");
                setDeleting(null);
                setEditing(null);
              }}
            >
              Delete goal
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
