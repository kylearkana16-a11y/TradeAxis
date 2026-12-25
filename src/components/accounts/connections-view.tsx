"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useEffect, useRef, useState } from "react";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge, Notice, PageFooter, PageHeader, PanelHead } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { connectionLabel, isDemo } from "@/lib/accounts/environment";
import { longDate } from "@/lib/dates";
import { isActive, type Account } from "@/lib/domain/types";
import { useOpen } from "@/state/use-open";
import { PERSONAL } from "@/lib/mode";
import { useWorkspace, useWorkspaceStatus } from "@/state/workspace-store";
import { WorkspaceEmpty } from "./workspace-empty";
import { ConnectionForm } from "./connection-form";
import { canConnect, ConnectorActions, maskedLogin, Mt5ConnectPanel, refreshFromServer, syncTone } from "./mt5-connect";
import { syncTime } from "@/lib/connector/state";

export function ConnectionsView() {
  const { accounts } = useWorkspace();
  const status = useWorkspaceStatus();
  const [adding, setAdding] = useState(false);
  // false = closed; true = opened from the header; an account id = opened for that saved account.
  const [connecting, setConnecting] = useState<boolean | string>(false);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (connecting) panel.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [connecting]);
  // The rows show what the server knows: read again every minute while the page is in view, so no Refresh button is needed.
  useEffect(() => {
    if (!PERSONAL) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshFromServer().catch(() => undefined);
    }, 60_000);
    return () => clearInterval(timer);
  }, []);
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
          <div className="financial-actions">
            {PERSONAL && (
              <Button variant="primary" onClick={() => setConnecting(true)}>
                <Glyph char="+" /> Connect MT5
              </Button>
            )}
            <Button variant={PERSONAL ? "default" : "primary"} onClick={() => setAdding(true)}>
              <Glyph char="+" /> Add connection
            </Button>
          </div>
        }
      />
      <div role="status">{message && <Notice>{message}</Notice>}</div>
      <div ref={panel}>
        {connecting && (
          <Mt5ConnectPanel
            key={String(connecting)}
            account={typeof connecting === "string" ? accounts.find((a) => a.id === connecting) : undefined}
            onClose={() => setConnecting(false)}
          />
        )}
      </div>
      {adding && <ConnectionForm onSaved={onSaved} onCancel={() => setAdding(false)} />}
      {PERSONAL && (
        <WorkspaceEmpty status={status} empty={!accounts.filter(isActive).length} text="No account connections yet. Add one with Add connection." />
      )}
      <Card className="panel conn-list">
        <PanelHead title="Trading accounts and sync status" description="Saved accounts and their records stay, connected or not." />
        {accounts.filter(isActive).map((a) => (
          <ConnectionCard key={a.id} account={a} onMessage={setMessage} onConnect={() => setConnecting(a.id)} />
        ))}
      </Card>
      <PageFooter>TradeAxis · Manual records and synthetic sample data; no live sync.</PageFooter>
    </>
  );
}

function ConnectionCard({ account, onMessage, onConnect }: { account: Account; onMessage: (text: string) => void; onConnect: () => void }) {
  const open = useOpen();
  const sync = account.connection?.sync;
  const connection = connectionLabel(account);
  const demo = isDemo(account);
  // A connector that is authorized but silent is brought back from the same panel (Open Connector, Troubleshooting).
  const reconnect = sync && ["disconnected", "offline", "failed"].includes(sync.state);
  const last = sync ? (sync.lastSuccessAt ? syncTime(sync.lastSuccessAt) : "—") : account.connection?.lastSuccessAt ? longDate(account.connection.lastSuccessAt.slice(0, 10)) : "—";
  return (
    <div className="connection-card account-row">
      <FirmIcon account={account} />
      <div className="account-row-main">
        <div className="account-row-name">
          <h3>{account.label}</h3>
          <Badge label={demo ? "Demo" : "Real"} tone={demo ? "neutral" : "info"} />
        </div>
        <div className="conn-detail">{`${account.name} · ${account.server} · ${account.platform} ${maskedLogin(account.login)}`}</div>
      </div>
      <div className="account-row-status">
        <Badge label={connection.label} tone={syncTone(sync?.state)} />
        <span className="conn-detail">{`Last sync: ${last}`}</span>
      </div>
      <div className="financial-actions account-row-actions">
        {PERSONAL && (canConnect(account) || reconnect) && (
          <Button size="small" variant="primary" aria-label={`${reconnect ? "Reconnect" : "Connect"} MT5: ${account.label}`} onClick={onConnect}>
            {reconnect ? "Reconnect" : "Connect"}
          </Button>
        )}
        {PERSONAL && <ConnectorActions account={account} onMessage={onMessage} refresh={false} />}
        {!demo && (
          <Button size="small" onClick={() => open.financeEntry(account.id)}>
            <Glyph char="+" /> Financial entry
          </Button>
        )}
        <Button size="small" onClick={() => open.account(account.id)} {...open.intent.account(account.id)}>
          Overview <Glyph char="›" />
        </Button>
      </div>
      {sync?.detail && <p className="conn-detail account-row-note">{sync.detail}</p>}
    </div>
  );
}
