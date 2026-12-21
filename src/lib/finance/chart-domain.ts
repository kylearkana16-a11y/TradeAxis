/** Axis range rounded outward to a step sized from the data. Only balances may start above zero. */
export function performanceDomain(values: readonly number[], percent: boolean, includeZero: boolean): [number, number] {
  const all = includeZero ? [0, ...values] : values;
  if (!all.length) return [0, 1];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const step = Math.max(percent ? 0.1 : 50, 10 ** Math.floor(Math.log10(high - low || 1)) / 2);
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  return [min, max === min ? max + step : max];
}
