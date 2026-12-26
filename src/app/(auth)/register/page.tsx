import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/auth/register-form";
import { LINK_NOTICES } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";
import { readServerEnv } from "@/server/env";
import { currentViewer } from "@/server/session";

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  if (!PERSONAL || (await currentViewer())) redirect("/");
  if (!readServerEnv().registration) redirect("/login");
  return <RegisterForm notice={LINK_NOTICES[(await searchParams).notice ?? ""]} />;
}
