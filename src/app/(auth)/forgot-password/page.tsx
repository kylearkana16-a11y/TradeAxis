import { ForgotForm } from "@/components/auth/forgot-form";
import { LINK_NOTICES } from "@/lib/auth";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  return <ForgotForm notice={LINK_NOTICES[(await searchParams).notice ?? ""]} />;
}
