"use client";

import { Card } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useState, type FormEvent } from "react";
import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import { DataImage } from "@/components/common/primitives";
import { CheckGrid } from "@/components/ui/check-grid";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { isActive, type Strategy } from "@/lib/domain/types";
import { IMAGE_ACCEPT, isImageData, readImages } from "@/lib/files";
import { isAssigned } from "@/lib/finance/attribution";
import { plural } from "@/lib/format";
import { emptyStrategy, MAX_REFERENCE_IMAGES, strategyNameError, TARGET_METHODS } from "@/lib/strategies";
import { PERSONAL } from "@/lib/mode";
import { formId, saveStrategyRecord } from "@/state/trading-saves";
import { setUi } from "@/state/ui-store";
import { StrategyImages } from "./strategy-images";
import { newId, saveStrategy, useWorkspace } from "@/state/workspace-store";

const ACCOUNTS = "stratAccounts";
const FILES = "stratReferenceFiles";

function TextArea({ id, label, ...area }: { id: string; label: string; defaultValue: string; placeholder: string }) {
  return (
    <Field label={label} htmlFor={id} full>
      <Textarea id={id} name={id} {...area} />
    </Field>
  );
}

interface StrategyFormProps {
  /** Omit to create a new strategy. */
  strategy?: Strategy;
  onSaved: (strategyId: string) => void;
  onCancel: () => void;
}

/** Playbook fields plus the accounts planned for the strategy. Saving never changes which trades are tagged. */
export function StrategyForm({ strategy, onSaved, onCancel }: StrategyFormProps) {
  const workspace = useWorkspace();
  const { accounts, strategies, assignments } = workspace;
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const initial = strategy ?? emptyStrategy;
  /** Saved images still kept. A removal applies only when the strategy is saved. */
  const [kept, setKept] = useState(initial.images);
  // Chosen once when the form opens, so a repeated submission saves one strategy.
  const [createdId] = useState(() => (PERSONAL ? formId() : newId("strategy")));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const text = (name: string) => formText(form, name);
    const name = text("stratName");
    const problem = strategyNameError(name, strategies, initial.id);
    if (problem) return setError(problem);

    setError("");
    setSaving(true);
    // An empty file input still submits one nameless entry.
    const files = form.getAll(FILES).filter((f): f is File => f instanceof File && f.name !== "");
    const { images, errors } = await readImages(files, {
      room: MAX_REFERENCE_IMAGES - kept.length,
      limitMessage: `Maximum ${MAX_REFERENCE_IMAGES} reference images per strategy.`,
      maxMegabytes: 2,
    });
    const id = initial.id || createdId;
    const record: Strategy = {
      id,
      name,
      description: text("stratDescription"),
      instruments: text("stratInstruments"),
      timeframe: text("stratTimeframe"),
      rr: text("stratRR"),
      target: text("stratTarget"),
      maxTrades: text("stratMaxTrades"),
      risk: text("stratRisk"),
      breakEven: text("stratBE"),
      entry: text("stratEntry"),
      exit: text("stratExit"),
      session: text("stratSession"),
      images: [...kept, ...images],
    };
    const accountIds = form.getAll(ACCOUNTS).map(String);
    if (PERSONAL) {
      const result = await saveStrategyRecord(record, accountIds);
      setSaving(false);
      if (!result.ok) return setError(result.error);
      setUi({
        strategyNotice: {
          strategyId: id,
          text: "Strategy saved. Trade attribution is unchanged.",
        },
      });
      return onSaved(id);
    }
    const stored = saveStrategy(record, accountIds, workspace);
    const saved = stored ? "Strategy saved in this browser." : "Strategy saved for this session only.";
    setUi({
      strategyNotice: { strategyId: id, text: [saved, ...errors].join(" ") },
    });
    onSaved(id);
  }

  return (
    <Card className="panel strategy-form page-panel">
      <h2>{strategy ? "Edit strategy" : "Create strategy"}</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        Set the playbook and assign it to one or more trading accounts.
      </p>
      <form onSubmit={submit} autoComplete="off">
        <div className="strat-field-list">
          <TextField id="stratName" label="Strategy name" defaultValue={initial.name} placeholder="e.g. Trend continuation" />
          <TextField id="stratInstruments" label="Trading instruments" defaultValue={initial.instruments} placeholder="XAUUSD, EURUSD" />
          <TextField id="stratTimeframe" label="Timeframe" defaultValue={initial.timeframe} placeholder="M15 / H1 / Any" />
          <TextField id="stratRR" label="Planned risk-to-reward" defaultValue={initial.rr} placeholder="e.g. 1:2" />
          <Field label="Target method" htmlFor="stratTarget">
            <NativeSelect id="stratTarget" name="stratTarget" defaultValue={initial.target} options={toOptions(TARGET_METHODS)} />
          </Field>
          <TextField id="stratMaxTrades" label="Maximum trades per day" defaultValue={initial.maxTrades} placeholder="Optional" />
          <TextField id="stratRisk" label="Planned risk per trade" defaultValue={initial.risk} placeholder="Optional owner setting" />
          <TextField id="stratBE" label="Break-even rule" defaultValue={initial.breakEven} placeholder="Optional" />
          <TextField id="stratSession" label="Trading session" defaultValue={initial.session} placeholder="London, New York, Asia" />
          <TextArea id="stratDescription" label="Description" defaultValue={initial.description} placeholder="Strategy summary" />
          <TextArea id="stratEntry" label="Entry criteria" defaultValue={initial.entry} placeholder="Setup and confirmation checklist" />
          <TextArea id="stratExit" label="Exit criteria" defaultValue={initial.exit} placeholder="Target and invalidation rules" />
          <div className="profile-field full" role="group" aria-labelledby="stratAccountsLabel">
            <Label id="stratAccountsLabel">Assigned accounts</Label>
            <span className="help">
              A strategy can be assigned to multiple accounts. Removing an assignment will not erase historical trade attribution.
            </span>
            <CheckGrid
              name={ACCOUNTS}
              items={accounts
                .filter((a) => isActive(a) || isAssigned(assignments, initial.id, a.id))
                .map((a) => ({
                  value: a.id,
                  title: a.label,
                  detail: `${a.name} · ${a.type}`,
                }))}
              checked={accounts.filter((a) => isAssigned(assignments, initial.id, a.id)).map((a) => a.id)}
            />
          </div>
          {PERSONAL &&
            (strategy ? (
              <StrategyImages strategyId={strategy.id} />
            ) : (
              <span className="help full">Save the strategy first, then add reference images to it.</span>
            ))}
          {!PERSONAL && initial.images.length > 0 && (
            <div className="profile-field full" role="group" aria-labelledby="stratImagesLabel">
              <Label id="stratImagesLabel">Saved reference images</Label>
              <span className="help">
                {kept.length < initial.images.length
                  ? `${plural(initial.images.length - kept.length, "image")} will be removed when you save.`
                  : "Removed images are deleted when you save."}
              </span>
              <div className="attachment-grid">
                {kept.map((image, index) => (
                  <div key={initial.images.indexOf(image)} className="attachment-card">
                    {isImageData(image.data) && <DataImage className="attachment-img strat-saved-image" src={image.data} alt={image.name} />}
                    <div className="attachment-caption">
                      <div>
                        <strong>{image.name}</strong>
                      </div>
                      <Button
                        size="small"
                        variant="ghost"
                        aria-label={`Remove ${image.name}`}
                        disabled={saving}
                        onClick={() => setKept(kept.filter((_, i) => i !== index))}
                      >
                        <Glyph char="✕" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {!PERSONAL && (
            <Field
              label="Reference chart images (optional)"
              htmlFor={FILES}
              help={`Up to ${MAX_REFERENCE_IMAGES} reference images, 2 MB each. Saved locally in preview.`}
              full
            >
              <Input id={FILES} name={FILES} type="file" accept={IMAGE_ACCEPT} multiple />
            </Field>
          )}
          <div className="full strat-actions">
            <Button variant="primary" type="submit" disabled={saving}>
              Save strategy
            </Button>
            <Button onClick={onCancel}>Cancel</Button>
          </div>
          <div className="profile-status full" role="alert">
            {error}
          </div>
        </div>
      </form>
    </Card>
  );
}
