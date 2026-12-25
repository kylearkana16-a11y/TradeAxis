"use client";

import Link from "next/link";
import { useState } from "react";
import { Notice, PanelHead } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { DesktopReviewItem } from "@/server/dal/connector";
import { authorizeDesktopAction } from "@/server/actions/connector";
import { INSTALLED_KEY, refreshFromServer, ZONES } from "./mt5-connect";

const MODE = { demo: "Demo", contest: "Contest", real: "Real" } as const;
const MARGIN = { hedging: "Hedging", netting: "Netting", exchange: "Exchange" } as const;

/**
 * P2J-R: the owner reviews what a TradeAxis Connector asks for and approves the accounts to connect. Only accounts that match exactly one
 * saved account can be ticked; nothing here creates, renames or reclassifies an account.
 */
export function DesktopAuthorize({ challenge, encoded, code, device, items }: { challenge: string; encoded: string; code: string; device: string; items: DesktopReviewItem[] }) {
  const eligible = items.filter((i) => "accountId" in i.match);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(eligible.map((i) => i.key)));
  const [zones, setZones] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [i.key, i.zone ?? ""])));
  const [state, setState] = useState<{ kind: "review" | "done" | "denied"; error?: string; labels?: string[] }>({ kind: "review" });
  const [busy, setBusy] = useState(false);

  const chosen = eligible.filter((i) => picked.has(i.key));
  const missingZone = chosen.some((i) => !zones[i.key]);
  const toggle = (key: string, on: boolean) => setPicked((old) => {
    const next = new Set(old);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  });

  async function authorize() {
    setBusy(true);
    const picks = chosen.map((i) => ({ key: i.key, accountId: (i.match as { accountId: string }).accountId, zone: zones[i.key] }));
    const result = await authorizeDesktopAction(challenge, encoded, picks);
    setBusy(false);
    if (!result.ok) return setState({ kind: "review", error: result.error });
    try {
      localStorage.setItem(INSTALLED_KEY, "1");
    } catch {
      /* private browsing: the page then offers the download again */
    }
    setState({ kind: "done", labels: result.data.approved.map((a) => a.label) });
    void refreshFromServer();
  }

  if (state.kind !== "review") {
    return (
      <Card className="panel" role="region" aria-label="Authorize TradeAxis Connector" data-testid="desktop-authorize">
        <PanelHead title={state.kind === "done" ? "Connector authorized" : "Request denied"} />
        <div role="status">
          {state.kind === "done" ? (
            <Notice>
              Authorized {state.labels!.join(", ")}. Return to TradeAxis Connector: it finishes connecting within a few seconds and starts
              synchronizing. This approval works once and expires in 10 minutes if the connector does not use it. You can close this tab.
            </Notice>
          ) : (
            <Notice>Nothing was connected. You can close this tab; TradeAxis Connector stops waiting after 10 minutes.</Notice>
          )}
        </div>
        <p className="conn-detail"><Link href="/accounts/connections">Go to Connections</Link></p>
      </Card>
    );
  }

  return (
    <Card className="panel authorize-card" role="region" aria-label="Authorize TradeAxis Connector" data-testid="desktop-authorize">
      <PanelHead
        title="Review the request"
        description={`TradeAxis Connector${device ? ` on ${device}` : ""} asks to report these MT5 accounts to your workspace.`}
      />
      <Notice>
        Check that TradeAxis Connector shows the code <b className="pairing-code" data-testid="match-code">{code}</b>. If it does not, or you did not
        start this, choose Deny.
      </Notice>
      <div className="conn-detail desktop-permissions">
        <p><b>It will:</b> read the balance, equity, open positions, pending orders and deal history (deposits and withdrawals included) of the accounts you tick, and send them to this workspace only.</p>
        <p><b>It will never:</b> place, change, cancel or close a trade, ask for or read a password, switch the account a terminal is signed in to, or read other files and applications.</p>
      </div>
      {eligible.length > 1 && (
        <div className="financial-actions">
          <Button size="small" onClick={() => setPicked(new Set(eligible.map((i) => i.key)))}>Select all eligible</Button>
          <Button size="small" onClick={() => setPicked(new Set())}>Clear</Button>
        </div>
      )}
      {items.map((item) => {
        const { identity } = item.detected;
        const matched = "accountId" in item.match ? item.match : null;
        const id = `acct-${identity.login}`;
        return (
          <div key={item.key} className="connection-card" data-testid="desktop-account">
            <div>
              <h3>
                <label className="inline-flex items-center gap-2" htmlFor={id}>
                  <Checkbox id={id} disabled={!matched} checked={!!matched && picked.has(item.key)} onChange={(e) => toggle(item.key, e.target.checked)} />
                  {`MT5 ${identity.login} · ${identity.server}`}
                </label>
              </h3>
              <div className="conn-detail">
                {`${identity.company || "Broker not reported"} · ${identity.currency} · MT5 reports ${MODE[identity.tradeMode]} · ${MARGIN[identity.marginMode]}${item.detected.terminal ? ` · ${item.detected.terminal}` : ""}`}
              </div>
              {matched ? (
                <p className="conn-detail">
                  Matches <b>{matched.label}</b> ({matched.environment === "demo" ? "Demo" : "Real"}{matched.type ? `, ${matched.type}` : ""} in TradeAxis; kept as saved).
                  {item.replaces && " It reports through another connector now, which this one replaces once it connects."}
                  {item.modeMismatch && " MT5 reports a different account type than TradeAxis: check the account before approving."}
                </p>
              ) : (
                <Notice className="warning">
                  {"problem" in item.match && item.match.problem}{" "}
                  {"create" in item.match && item.match.create && <Link href="/accounts">Open Accounts</Link>}
                </Notice>
              )}
              {matched && (
                <Field
                  label="Broker server time zone"
                  htmlFor={`zone-${identity.login}`}
                  help={item.zoneConfirmed ? "Confirmed for this account earlier." : item.zone ? "Suggested from the terminal's current server time. Confirm it." : "MT5 does not name its server zone. Choose it."}
                >
                  <NativeSelect id={`zone-${identity.login}`} value={zones[item.key] ?? ""} options={ZONES} onValueChange={(value) => setZones((z) => ({ ...z, [item.key]: value }))} />
                </Field>
              )}
            </div>
          </div>
        );
      })}
      <div role="status">{state.error && <Notice className="warning">{state.error}</Notice>}</div>
      {!eligible.length && <Notice className="warning">No detected account can be connected yet. Fix the notes above, then reload this page.</Notice>}
      <div className="financial-actions">
        <Button variant="primary" busy={busy} disabled={!chosen.length || missingZone} onClick={authorize}>
          {busy ? "Authorizing…" : `Authorize ${chosen.length} account${chosen.length === 1 ? "" : "s"}`}
        </Button>
        <Button disabled={busy} onClick={() => setState({ kind: "denied" })}>Deny</Button>
      </div>
    </Card>
  );
}
