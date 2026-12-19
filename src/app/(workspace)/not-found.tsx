import { PageHeader } from "@/components/common/primitives";
import { ButtonLink } from "@/components/ui/button";

export default function NotFound() {
  return (
    <PageHeader
      title="Page not found"
      description="This page does not exist."
      actions={<ButtonLink href="/">Back to Overview</ButtonLink>}
    />
  );
}
