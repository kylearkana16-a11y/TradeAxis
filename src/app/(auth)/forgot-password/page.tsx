import { ForgotForm } from "@/components/auth/forgot-form";

export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const expired = (await searchParams).notice === "link";
  return (
    <ForgotForm
      notice={expired ? "That link has expired, was already used or was opened in another browser. Ask for a new one." : undefined}
    />
  );
}
