"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState } from "react";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge, Notice, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { connectionLabel } from "@/lib/accounts/environment";
import { longDate } from "@/lib/dates";
import { isActive, type Account } from "@/lib/domain/types";
import { useOpen } from "@/state/use-open";
import { PERSONAL } from "@/lib/mode";
import { useWorkspace, useWorkspaceStatus } from "@/state/workspace-store";
import { WorkspaceEmpty } from "./workspace-empty";
import { ConnectionForm } from "./connection-form";

export function ConnectionsView() {
  const { accounts } = useWorkspace();
  const status = useWorkspaceStatus();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const onSaved = (text: string) => {
    setMessage(text);
    setAdding(false);
  };

  return (
    <>
      <ButtonLink size="small" className="back-button" href="/accounts">
        <Glyph char="‹" /> Accounts
      </ButtonLink>
      <PageHeader
        title="Account connections"
        description="Manage connection identities and account setup costs."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Glyph char="+" /> Add connection
          </Button>
        }
      />
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      {adding && <ConnectionForm onSaved={onSaved} onCancel={() => setAdding(false)} />}
      {PERSONAL && (
        <WorkspaceEmpty status={status} empty={!accounts.filter(isActive).length} text="No account connections yet. Add one with Add connection." />
      )}
      <Card className="panel conn-list">
        <PanelHead title="Trading accounts and sync status" description="Saved accounts remain available even while disconnected." />
        {accounts.filter(isActive).map((a) => (
          <ConnectionCard key={a.id} account={a} />
        ))}
      </Card>
      <PageFooter>TradeAxis · Manual records and synthetic sample data; no live sync.</PageFooter>
    </>
  );
}

function ConnectionCard({ account }: { account: Account }) {
  const open = useOpen();
  return (
    <div className="connection-card">
      <FirmIcon account={account} />
      <div>
        <h3>{account.label}</h3>
        <div className="conn-detail">{`${account.name} · ${account.platform} #${account.login} · ${account.server}`}</div>
        <Badge label={connectionLabel(account).label} tone="neutral" />{" "}
        <span className="portfolio-sub">{`Last sync: ${account.connection?.lastSuccessAt ? longDate(account.connection.lastSuccessAt.slice(0, 10)) : "—"}`}</span>
      </div>
      <div className="financial-actions">
        <Button size="small" onClick={() => open.account(account.id)} {...open.intent.account(account.id)}>
          Overview <Glyph char="›" />
        </Button>
        <Button size="small" onClick={() => open.financeEntry(account.id)}>
          <Glyph char="+" /> Financial entry
        </Button>
      </div>
    </div>
  );
}
