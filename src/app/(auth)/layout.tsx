import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { AuthCard } from "@/components/auth/auth-card";
import { PERSONAL } from "@/lib/mode";

export default function AuthLayout({ children }: { children: ReactNode }) {
  if (!PERSONAL) redirect("/");
  return <AuthCard>{children}</AuthCard>;
}
