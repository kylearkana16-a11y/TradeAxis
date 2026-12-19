import { notFound } from "next/navigation";
import { PendingPage } from "@/components/layout/pending-page";

/** Sections whose V13 page is not built yet. Remove an entry when its real route is added. */
const PENDING: Record<string, string> = {
  accounts: "Accounts",
  "prop-firms": "Prop Firms",
  finances: "Finances",
  calendar: "Calendar",
  journal: "Journal",
  analytics: "Analytics",
  strategies: "Strategies",
  reports: "Reports",
  certificates: "Certificates",
  imports: "Imports",
  settings: "Settings",
};

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(PENDING).map((section) => ({ slug: [section] }));

export default async function PendingSectionPage({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const title = PENDING[slug.join("/")];
  if (!title) notFound();
  return <PendingPage title={title} />;
}
