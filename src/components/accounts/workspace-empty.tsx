"use client";

import { Notice } from "@/components/common/primitives";
import type { AccountsStatus } from "@/state/workspace-store";

/**
 * Loading and empty states of the saved accounts of a personal workspace. A failed read shows nothing here: the alert above every page
 * says so, and an empty list is never claimed while the records are unknown.
 */
export function WorkspaceEmpty({ status, empty, text }: { status: AccountsStatus; empty: boolean; text: string }) {
  if (status === "loading") {
    return (
      <div role="status" aria-busy="true">
        <Notice className="mb-4">Loading your accounts…</Notice>
      </div>
    );
  }
  if (status !== "ready" || !empty) return null;
  return (
    <div role="status">
      <Notice className="mb-4">{text}</Notice>
    </div>
  );
}
