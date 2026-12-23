"use client";

import { Notice } from "@/components/common/primitives";
import { useWorkspaceStatus } from "@/state/workspace-store";

const TEXT = {
  error: "Your accounts could not be read from the database. Nothing is shown in their place, and nothing was changed. Reload the page to try again.",
  denied: "Permission denied while reading your accounts. Nothing is shown in their place. Sign out and sign in again.",
};

/** On every page of a personal workspace whose accounts could not be read, so no page passes the failure off as an empty workspace. */
export function AccountsUnavailable() {
  const status = useWorkspaceStatus();
  if (status !== "error" && status !== "denied") return null;
  return (
    <div role="alert">
      <Notice className="mb-4">{TEXT[status]}</Notice>
    </div>
  );
}
