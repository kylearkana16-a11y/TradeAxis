import { redirect } from "next/navigation";
import { CodeForm } from "@/components/auth/code-form";
import { currentViewer } from "@/server/session";
import { PERSONAL } from "@/lib/mode";

export default async function CodePage() {
  if (!PERSONAL || (await currentViewer())) redirect("/");
  return <CodeForm />;
}
