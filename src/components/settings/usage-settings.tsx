"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/motion";
import { DetailPair } from "@/components/common/primitives";
import { PERSONAL } from "@/lib/mode";
import { freeMb, type Usage, usedMb } from "@/lib/usage";
import { loadUsageAction } from "@/server/actions/usage";
import { callServer } from "@/state/saved-records";

/** P2K.4: what the workspace uses of its limits. Figures come from the server at every visit; a failed read is shown as one. */
export function UsageSettings() {
  const [answer, setAnswer] = useState<{ usage: Usage } | { error: string } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (!PERSONAL) return;
    let open = true;
    void callServer(() => loadUsageAction()).then((r) => open && setAnswer(r.ok ? { usage: r.data } : { error: r.error }));
    return () => {
      open = false;
    };
  }, [turn]);
  if (!PERSONAL) return null;
  return (
    <Card className="panel info-card" aria-busy={!answer}>
      <h2>Usage</h2>
      {!answer && <p>Loading usage…</p>}
      {answer && "error" in answer && (
        <>
          <p role="alert">{answer.error}</p>
          <Button onClick={() => (setAnswer(null), setTurn(turn + 1))}>Try again</Button>
        </>
      )}
      {answer && "usage" in answer && <Figures usage={answer.usage} />}
    </Card>
  );
}

function Figures({ usage: u }: { usage: Usage }) {
  const used = u.stored + u.reserved;
  const full = used >= u.storageLimit;
  return (
    <>
      <DetailPair label="Storage used" value={`${usedMb(used)} of ${freeMb(u.storageLimit)}`} />
      <DetailPair label="Storage available" value={freeMb(u.storageLimit - used)} />
      <ProgressBar label="Storage used" value={Math.min(used, u.storageLimit)} total={u.storageLimit} />
      {full && <p role="status">Storage is full. Saved files stay; remove some to add new ones.</p>}
      <DetailPair label="Connected MT5 accounts" value={String(u.connected)} />
      <DetailPair label="Account capacity" value={`${u.accountLimit} accounts, ${Math.max(0, u.accountLimit - u.connected)} free`} />
      {u.connected >= u.accountLimit && <p role="status">No more accounts can be connected. Connected ones keep synchronizing.</p>}
    </>
  );
}
