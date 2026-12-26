import type { ConsentRecord } from "@/lib/consent";
import type { Workspace } from "@/state/workspace-store";

/** P2K.5: profile details of a signed-in user, their answers and the getting-started guide. */
export const HEARD_FROM = [
  { value: "facebook", label: "Facebook" }, { value: "instagram", label: "Instagram" }, { value: "tiktok", label: "TikTok" },
  { value: "youtube", label: "YouTube" }, { value: "google", label: "Google" }, { value: "friend", label: "Friend or referral" },
  { value: "community", label: "Trading community" }, { value: "other", label: "Other" }, { value: "undisclosed", label: "Prefer not to say" },
] as const;

export const NAME_MAX = 60;
const USERNAME = /^[a-z0-9_]{3,20}$/;
/** Names that would pass for TradeAxis itself. */
const RESERVED = /^(admin|administrator|support|help|security|system|root|staff|team|official|moderator|owner|billing|api|null|undefined)$|tradeaxis/;

export interface ProfileInput { firstName: string; lastName: string; username: string; displayName: string; country: string; style: string; timezone: string; bio: string }
export type ProfileField = keyof ProfileInput;

export const isTimeZone = (zone: string) => {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{1,63}$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** One line of plain text: no control or invisible direction characters, single spaces. */
const line = (value: string, max: number) => value.normalize("NFC").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Cleaned values, or what to correct. An empty username is allowed and means none. */
export function parseProfile(input: ProfileInput): { value: ProfileInput } | { field: ProfileField; error: string } {
  const username = input.username.trim().toLowerCase().replace(/^@/, "");
  if (username && !USERNAME.test(username)) return { field: "username", error: "Use 3 to 20 letters, digits or underscores for the username." };
  if (username && RESERVED.test(username)) return { field: "username", error: "This username is reserved. Choose another one." };
  const timezone = input.timezone.trim() || "Asia/Manila";
  if (!isTimeZone(timezone)) return { field: "timezone", error: "Choose a time zone from the list." };
  return {
    value: {
      username, timezone, firstName: line(input.firstName, NAME_MAX), lastName: line(input.lastName, NAME_MAX), displayName: line(input.displayName, 40),
      country: line(input.country, 80), style: line(input.style, 80),
      bio: input.bio.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, " ").trim().slice(0, 500),
    },
  };
}

/** What the server knows about the signed-in user besides the trading records. */
export interface Me {
  firstName: string;
  lastName: string;
  username: string;
  onboarding: "pending" | "done";
  guideHidden: boolean;
  guideDone: string[];
  consents: ConsentRecord[];
  /** Public accounts: MT5 needs its own consent, and the account can be deleted here. */
  publicAccount: boolean;
}

export type GuideMark = "download" | "explore";
export const isGuideMark = (value: unknown): value is GuideMark => value === "download" || value === "explore";

export interface GuideStep { id: string; title: string; done: boolean; href: string }
/** Steps are ticked by what is really saved. Only downloading and exploring leave no record, so those are remembered when opened. */
export function guideSteps(me: Me, workspace: Pick<Workspace, "accounts" | "trades">): GuideStep[] {
  const syncs = workspace.accounts.flatMap((a) => a.connection?.sync ?? []);
  const connected = syncs.some((s) => !["not_connected", "disconnected"].includes(s.state));
  const synchronized = workspace.accounts.some((a) => a.connection?.method === "agent" && a.connection.lastSuccessAt);
  return [
    { id: "profile", title: "Complete your profile", done: Boolean(me.firstName && me.username), href: "/settings?tab=profile" },
    { id: "account", title: "Create your first trading account", done: workspace.accounts.length > 0, href: "/accounts/connections" },
    { id: "download", title: "Download TradeAxis Connector", done: me.guideDone.includes("download") || connected || synchronized, href: "/accounts/connections" },
    { id: "connect", title: "Connect MT5", done: connected || synchronized, href: "/accounts/connections" },
    { id: "trades", title: "View synchronized trades", done: synchronized && workspace.trades.length > 0, href: "/journal" },
    { id: "explore", title: "Explore Journal and Analytics", done: me.guideDone.includes("explore"), href: "/analytics" },
  ];
}
