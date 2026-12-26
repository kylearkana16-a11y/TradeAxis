import { MB } from "@/lib/attachments";

/** P2K.4: what a workspace uses of its limits, as Workspace Settings shows it. The database holds the limits and decides (usage_limits). */
export interface Usage {
  /** Bytes of stored files, those whose removal is not confirmed yet included. */
  stored: number;
  /** Bytes held for uploads under way and for automatic screenshots waiting to be saved. */
  reserved: number;
  storageLimit: number;
  connected: number;
  accountLimit: number;
}

/** "12.4 MB". Rounded up, so space in use is never shown as less than it is. */
export const usedMb = (bytes: number) => `${(Math.ceil((bytes / MB) * 10) / 10).toLocaleString("en-US")} MB`;
/** Rounded down, so free space is never shown as more than it is. */
export const freeMb = (bytes: number) => `${(Math.floor((Math.max(0, bytes) / MB) * 10) / 10).toLocaleString("en-US")} MB`;

export function waitText(seconds: number): string {
  if (seconds < 60) return `Wait ${Math.max(1, Math.ceil(seconds))} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return `Wait ${minutes} minute${minutes === 1 ? "" : "s"}`;
}
