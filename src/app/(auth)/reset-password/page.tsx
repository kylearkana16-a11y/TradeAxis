import { redirect } from "next/navigation";
import { ResetForm } from "@/components/auth/reset-form";
import { PERSONAL } from "@/lib/mode";
import { requireUser } from "@/server/session";

export default async function ResetPasswordPage() {
  if (!PERSONAL) redirect("/");
  if (!(await requireUser()).provedMailbox) redirect("/forgot-password");
  return <ResetForm />;
}
