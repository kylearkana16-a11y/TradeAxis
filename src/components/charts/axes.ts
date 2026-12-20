/** Axis styling shared by every chart. */
export const AXIS = { tick: { fill: "var(--muted)" }, tickLine: false, axisLine: false } as const;

/** Evenly spaced round ticks that cover every value and always include zero. `minRange` keeps flat data readable. */
export function usdTicks(values: readonly number[], minRange = 100): number[] {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const range = Math.max(minRange, max - min);
  for (let unit = minRange / 10; ; unit *= 10) {
    for (const interval of [unit, unit * 2, unit * 2.5, unit * 5]) {
      if (range / interval > 5.5) continue;
      const first = Math.floor(min / interval);
      const last = Math.max(first + 1, Math.ceil(max / interval));
      return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * interval);
    }
  }
}

/** Four equal steps across a given range. */
export const evenTicks = ([min, max]: readonly [number, number]) => Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);
