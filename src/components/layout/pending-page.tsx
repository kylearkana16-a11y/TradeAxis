import { PageHeader } from "@/components/common/primitives";

/** Temporary stand-in that keeps navigation working until the section's V13 page is built. */
export function PendingPage({ title }: { title: string }) {
  return <PageHeader title={title} description="This page is not built yet." />;
}
