import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { LINK_NOTICES } from "@/lib/auth";
import { currentViewer } from "@/server/session";
import { PERSONAL } from "@/lib/mode";

const NOTICES: Record<string, string> = {
  password: "Your password was changed. Sign in with the new one.",
  ...LINK_NOTICES,
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if (!PERSONAL || (await currentViewer())) redirect("/");
  return <LoginForm notice={NOTICES[(await searchParams).notice ?? ""]} />;
}
