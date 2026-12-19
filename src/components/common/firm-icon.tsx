import type { Account } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

const TONES: Record<string, string> = { EE: "edge", MT5: "mt" };

export function FirmIcon({ account }: { account: Account }) {
  return <div className={cn("firm-icon", TONES[account.code])}>{account.code}</div>;
}
