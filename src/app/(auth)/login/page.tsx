import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { LINK_NOTICES, safeReturn } from "@/lib/auth";
import { readServerEnv } from "@/server/env";
import { currentViewer } from "@/server/session";
import { botSiteKey } from "@/server/turnstile";
import { PERSONAL } from "@/lib/mode";

const NOTICES: Record<string, string> = {
  password: "Your password was changed. Sign in with the new one.",
  created: "Your account is ready. Sign in with your password.",
  ended: "This session was ended. Sign in again.",
  deleted: "Your account was deleted.",
  ...LINK_NOTICES,
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ notice?: string; next?: string }> }) {
  const params = await searchParams;
  const next = safeReturn(params.next);
  if (!PERSONAL || (await currentViewer())) redirect(next ?? "/");
  return <LoginForm notice={NOTICES[params.notice ?? ""] ?? (next ? "Sign in to authorize TradeAxis Connector." : undefined)} next={next} registration={readServerEnv().registration} botKey={botSiteKey()} />;
}
