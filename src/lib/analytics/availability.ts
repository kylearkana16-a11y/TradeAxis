/** Why a metric has no value. Pages print these instead of a zero or an estimate. */
export const UNAVAILABLE = {
  multiAccount: "Select one account. Percentage gains of several accounts are not averaged.",
  noBase: "Needs a balance snapshot (live) or a nominal allocation (prop).",
  noTrades: "No closed trades in this selection.",
  tradeFilter: "Account returns are not split by instrument, strategy or other trade filters.",
  equity: "Needs recorded equity snapshots from a broker connection.",
  margin: "Needs recorded margin snapshots from a broker connection.",
  risk: "Needs an initial risk on the trades.",
  lots: "Lot sizes are not recorded.",
  pips: "Pip values are not recorded.",
  times: "Open and close times are not recorded.",
  days: "Needs at least 20 trading days.",
  riskOfRuin: "Needs a validated model and a long trade history. None is approved.",
  excursion: "Needs intratrade price data (MAE/MFE).",
  profitMargin: "No approved definition. Profit margin needs an agreed denominator; it is not broker margin.",
} as const;
