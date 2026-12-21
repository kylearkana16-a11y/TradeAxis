import type { Account, CashRecord, Strategy, Trade, TraderProfile } from "@/lib/domain/types";

/** Starting records of a personal workspace: none. */
export const fixtureAccounts: Account[] = [];
export const fixtureCash: CashRecord[] = [];
export const fixtureStrategies: Strategy[] = [];
export const fixtureTrades: Trade[] = [];
export const fixtureProfile: TraderProfile = {
  name: "My Trading Profile",
  email: "",
  displayName: "Trader",
  bio: "",
  country: "",
  style: "",
  timezone: "Asia/Manila",
  photo: "",
};
