import { DesktopAuthorize } from "@/components/accounts/desktop-authorize";
import { Notice, PageHeader, PanelHead } from "@/components/common/primitives";
import { SyncConsent } from "@/components/onboarding/sync-consent";
import { Card } from "@/components/ui/card";
import { CHALLENGE, matchCode, parseDetected } from "@/lib/connector/protocol";
import { PERSONAL } from "@/lib/mode";
import { reviewDesktop } from "@/server/dal/connector";
import { requireUser } from "@/server/session";

/**
 * P2J-R: the trusted page TradeAxis Connector opens in the browser. The owner is signed in (the proxy returns here after sign-in), reviews the
 * MT5 accounts the connector detected, and approves the ones to connect. The link carries no secret: only the challenge and the detected
 * accounts, which are matched here against the saved accounts and verified again when the connector claims them.
 */
export const dynamic = "force-dynamic";

export default async function ConnectorAuthorizePage({ searchParams }: { searchParams: Promise<{ c?: string; a?: string; n?: string }> }) {
  const { c = "", a = "", n = "" } = await searchParams;
  const header = <PageHeader title="Authorize TradeAxis Connector" description="Reporting-only MT5 synchronization for this workspace. It never trades." />;
  const broken = (text: string) => (
    <>
      {header}
      <Card className="panel" role="region" aria-label="Authorize TradeAxis Connector">
        <PanelHead title="This request cannot be used" />
        <Notice className="warning">{text}</Notice>
      </Card>
    </>
  );
  if (!PERSONAL) return broken("TradeAxis Connector works with the private workspace only.");
  const viewer = await requireUser();
  if (!CHALLENGE.test(c)) return broken("This authorization link is damaged or incomplete. Start again in TradeAxis Connector.");
  const detected = parseDetected(a);
  if ("error" in detected) return broken(detected.error);
  const items = await reviewDesktop(viewer, detected);
  const device = n.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40);
  return (
    <>
      {header}
      <SyncConsent>
        <DesktopAuthorize challenge={c} encoded={a} code={matchCode(c)} device={device} items={items} />
      </SyncConsent>
    </>
  );
}
