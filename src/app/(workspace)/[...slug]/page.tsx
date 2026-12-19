import { notFound } from "next/navigation";
import { PendingPage } from "@/components/layout/pending-page";

/** Sections whose V13 page is not built yet. Remove an entry when its real route is added. */
const PENDING: Record<string, string> = {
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

/** Sections whose detail pages are already linked to, e.g. /journal/[tradeId]. */
const WITH_DETAILS = ["calendar", "journal", "strategies"];

export const generateStaticParams = () => Object.keys(PENDING).map((section) => ({ slug: [section] }));

export default async function PendingSectionPage({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const [section, ...rest] = slug;
  const title = Object.hasOwn(PENDING, section) ? PENDING[section] : undefined;
  if (!title || rest.length > (WITH_DETAILS.includes(section) ? 1 : 0)) notFound();
  return <PendingPage title={title} />;
}
