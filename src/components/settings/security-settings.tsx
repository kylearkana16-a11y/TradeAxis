"use client";

import { useActionState, useEffect, useState } from "react";
import { AuthMessage } from "@/components/auth/auth-card";
import { PasswordField } from "@/components/auth/password-field";
import { PasswordPair } from "@/components/auth/password-pair";
import { Badge, DetailPair } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { syncTime } from "@/lib/connector/state";
import { endSessionAction, listSessionsAction } from "@/server/actions/account";
import { changePassword } from "@/server/actions/auth";
import type { SessionItem } from "@/server/dal/identity";
import { callServer } from "@/state/saved-records";
import { toast } from "@/state/toasts";
import { useWorkspace } from "@/state/workspace-store";

export function SecuritySettings() {
  const { accounts } = useWorkspace();
  const connected = accounts.filter((a) => a.connection?.sync && !["not_connected", "disconnected"].includes(a.connection.sync.state)).length;
  return (
    <div className="grid gap-4">
      <ChangePassword />
      <Sessions />
      <Card className="panel info-card">
        <h2>Connected devices</h2>
        <DetailPair label="MT5 accounts with a connector" value={String(connected)} />
        <p>Each connector can be disconnected on the Connections page. Synchronized records stay.</p>
        <ButtonLink href="/accounts/connections">Manage connected devices</ButtonLink>
      </Card>
      <Card className="panel info-card">
        <h2>Two-factor authentication</h2>
        <DetailPair label="Status" value="Not available yet" />
        <p>Until then, use a long password that you use nowhere else.</p>
      </Card>
    </div>
  );
}

function ChangePassword() {
  const [state, action, pending] = useActionState(changePassword, {});
  return (
    <Card className="panel info-card">
      <h2>Password</h2>
      <p>Changing it signs you out on every device. MT5 connectors keep working.</p>
      <form action={action} className="security-form">
        <PasswordField id="current" label="Current password" autoComplete="current-password" />
        <PasswordPair label="New password" repeat="Repeat new password" />
        <AuthMessage error={state.error} />
        <Button type="submit" variant="primary" busy={pending}>{pending ? "Changing…" : "Change password"}</Button>
      </form>
    </Card>
  );
}

function Sessions() {
  const [answer, setAnswer] = useState<{ sessions: SessionItem[] } | { error: string } | null>(null);
  const [turn, setTurn] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let open = true;
    void callServer(() => listSessionsAction()).then((r) => open && setAnswer(r.ok ? { sessions: r.data } : { error: r.error }));
    return () => {
      open = false;
    };
  }, [turn]);
  async function end(id: string | null) {
    setBusy(id ?? "all");
    const result = await callServer(() => endSessionAction(id));
    setBusy(null);
    if (!result.ok) return toast(result.error, "error");
    setAnswer({ sessions: result.data });
    toast(id ? "Session ended" : "Other sessions ended");
  }
  const sessions = answer && "sessions" in answer ? answer.sessions : [];
  return (
    <Card className="panel info-card" aria-busy={!answer} data-testid="sessions">
      <h2>Active sessions</h2>
      {!answer && <p>Loading sessions…</p>}
      {answer && "error" in answer && (
        <>
          <p role="alert">{answer.error}</p>
          <Button onClick={() => (setAnswer(null), setTurn(turn + 1))}>Try again</Button>
        </>
      )}
      {sessions.map((s) => (
        <div key={s.id} className="detail-pair" data-testid="session">
          <span>
            <b>{s.device}</b> {s.current && <Badge label="This device" tone="received" />}
            <small className="session-times">{`Signed in ${syncTime(s.createdAt)} · last used ${syncTime(s.lastSeenAt)}`}</small>
          </span>
          {!s.current && <Button size="small" aria-label={`End the session on ${s.device}`} busy={busy === s.id} disabled={busy !== null} onClick={() => end(s.id)}>End</Button>}
        </div>
      ))}
      {sessions.some((s) => !s.current) && (
        <div className="financial-actions mt-3"><Button busy={busy === "all"} disabled={busy !== null} onClick={() => end(null)}>End all other sessions</Button></div>
      )}
    </Card>
  );
}
