import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConfirmForm } from "@/components/auth/confirm-form";
import { emailedLink } from "@/lib/auth";
import { PERSONAL } from "@/lib/mode";

/** The address holds a one-time token, so it is never passed on to another site. */
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function ConfirmPage({ searchParams }: { searchParams: Promise<{ type?: string | string[]; token_hash?: string | string[] }> }) {
  const params = await searchParams;
  const link = PERSONAL ? emailedLink(params.type, params.token_hash) : null;
  if (!link) redirect("/login?notice=link");
  return <ConfirmForm type={link.type} token={link.token} />;
}
