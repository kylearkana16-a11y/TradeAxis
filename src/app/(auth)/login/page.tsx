import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { LINK_NOTICES, safeReturn } from "@/lib/auth";
import { currentViewer } from "@/server/session";
import { PERSONAL } from "@/lib/mode";

const NOTICES: Record<string, string> = {
  password: "Your password was changed. Sign in with the new one.",
  ...LINK_NOTICES,
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ notice?: string; next?: string }> }) {
  const params = await searchParams;
  const next = safeReturn(params.next);
  if (!PERSONAL || (await currentViewer())) redirect(next ?? "/");
  return <LoginForm notice={NOTICES[params.notice ?? ""] ?? (next ? "Sign in to authorize TradeAxis Connector." : undefined)} next={next} />;
}
