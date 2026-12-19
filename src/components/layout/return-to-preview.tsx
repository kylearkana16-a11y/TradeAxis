"use client";

import { ButtonLink } from "@/components/ui/button";
import { setDemoSignedOut } from "@/state/ui-store";

export function ReturnToPreview() {
  return (
    <ButtonLink variant="primary" href="/" onClick={() => setDemoSignedOut(false)}>
      Return to preview
    </ButtonLink>
  );
}
