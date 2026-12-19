import type { Strategy } from "@/lib/domain/types";

const blank = { timeframe: "", maxTrades: "1", risk: "", breakEven: "", entry: "", exit: "", session: "", images: [] };

/** Owner-editable starter templates. */
export const fixtureStrategies: Strategy[] = [
  { ...blank, id: "snr", name: "SNR", description: "Support and Resistance", instruments: "XAUUSD, USDJPY", rr: "1:2", target: "Fixed RR" },
  { ...blank, id: "crt", name: "CRT", description: "Candle Range Theory", instruments: "EURUSD", rr: "Minimum 1:2", target: "Liquidity-based" },
  { ...blank, id: "breakout", name: "Breakout", description: "Breakout strategy", instruments: "US30, NAS100, USOIL", rr: "Minimum 1:3", target: "Liquidity-based" },
];
