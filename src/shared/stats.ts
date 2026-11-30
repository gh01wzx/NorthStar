// The statistics behind the reviews. They answer one question before anything is said: could this
// be chance? Everything here is a pure function of counts, so it can be checked by simulation.

const logFactorials: number[] = [0];
function logFactorial(n: number): number {
  for (let i = logFactorials.length; i <= n; i++) logFactorials.push(logFactorials[i - 1]! + Math.log(i));
  return logFactorials[n]!;
}

// Fisher's exact test, two-sided: how likely a difference at least this unusual is if both groups
// share one rate. Exact, so it holds for the small counts a habit has.
export function fisherExact(doneA: number, totalA: number, doneB: number, totalB: number): number {
  const done = doneA + doneB, total = totalA + totalB;
  if (!totalA || !totalB) return 1;
  const base = logFactorial(total) - logFactorial(done) - logFactorial(total - done);
  const chance = (x: number) => Math.exp(logFactorial(totalA) - logFactorial(x) - logFactorial(totalA - x)
    + logFactorial(totalB) - logFactorial(done - x) - logFactorial(totalB - done + x) - base);
  const observed = chance(doneA);
  let p = 0;
  for (let x = Math.max(0, done - totalB); x <= Math.min(totalA, done); x++) {
    const value = chance(x);
    if (value <= observed * (1 + 1e-9)) p += value;
  }
  return Math.min(1, p);
}

export interface Range { low: number; high: number }
// Wilson score range: the rates that fit what was seen, about 95 times in 100.
export function wilson(done: number, total: number, z = 1.96): Range {
  if (!total) return { low: 0, high: 1 };
  const p = done / total, scale = 1 + z * z / total;
  const middle = (p + z * z / (2 * total)) / scale;
  const half = z * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total)) / scale;
  return { low: Math.max(0, middle - half), high: Math.min(1, middle + half) };
}

// Newcombe's range for the difference A - B between two rates.
export function differenceRange(doneA: number, totalA: number, doneB: number, totalB: number): Range {
  const a = totalA ? doneA / totalA : 0, b = totalB ? doneB / totalB : 0;
  const ra = wilson(doneA, totalA), rb = wilson(doneB, totalB);
  return { low: a - b - Math.sqrt((a - ra.low) ** 2 + (rb.high - b) ** 2), high: a - b + Math.sqrt((ra.high - a) ** 2 + (b - rb.low) ** 2) };
}

// Benjamini-Hochberg: which of many tests to believe so that about a share q of those believed are
// chance. Looking at fifty patterns without this finds a few in pure noise every month.
export function believable(pValues: readonly number[], q: number): boolean[] {
  const order = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  let last = -1;
  order.forEach((item, rank) => { if (item.p <= q * (rank + 1) / order.length) last = rank; });
  const result = pValues.map(() => false);
  for (let rank = 0; rank <= last; rank++) result[order[rank]!.index] = true;
  return result;
}

export function quantile(values: readonly number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * share, below = Math.floor(at);
  return sorted[below]! + (sorted[Math.min(sorted.length - 1, below + 1)]! - sorted[below]!) * (at - below);
}
export const median = (values: readonly number[]) => quantile(values, 0.5);

// The range that holds the true median about 95 times in 100, from the order of the values alone.
// Null below six values, where no such range exists.
export function medianRange(values: readonly number[]): Range | null {
  const n = values.length;
  if (n < 6) return null;
  const sorted = [...values].sort((a, b) => a - b);
  let tail = 0, k = 0;
  for (let i = 0; i < n / 2; i++) {
    tail += Math.exp(logFactorial(n) - logFactorial(i) - logFactorial(n - i) - n * Math.LN2);
    if (tail > 0.025) break;
    k = i + 1;
  }
  return k ? { low: sorted[k - 1]!, high: sorted[n - k]! } : null;
}

// Clock times wrap at midnight, so 23:50 and 00:10 are twenty minutes apart. Times are turned so
// the emptiest part of the day is the edge before they are sorted. Minutes from midnight.
export interface ClockSummary { median: number; from: number; to: number; range: Range | null; count: number }
export function clockSummary(minutes: readonly number[]): ClockSummary | null {
  if (!minutes.length) return null;
  const sorted = [...minutes].sort((a, b) => a - b);
  let edge = 0, widest = -1;
  sorted.forEach((value, index) => {
    const gap = index + 1 < sorted.length ? sorted[index + 1]! - value : sorted[0]! + 1440 - value;
    if (gap > widest) { widest = gap; edge = sorted[(index + 1) % sorted.length]!; }
  });
  const turned = minutes.map(value => (value - edge + 1440) % 1440);
  const back = (value: number) => (Math.round(value) + edge) % 1440;
  const range = medianRange(turned);
  return { median: back(median(turned)), from: back(quantile(turned, 0.1)), to: back(quantile(turned, 0.9)),
    range: range && { low: back(range.low), high: back(range.high) }, count: minutes.length };
}
// Signed minutes from one clock time to another the short way round, from -720 to 719.
export const clockDifference = (from: number, to: number) => ((to - from + 2160) % 1440) - 720;

// Mann-Kendall: whether a series tends up or down, whatever its shape. Returns p and a direction.
export function trend(values: readonly number[]): { p: number; direction: number } {
  const n = values.length;
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) s += Math.sign(values[j]! - values[i]!);
  const ties = new Map<number, number>();
  for (const value of values) ties.set(value, (ties.get(value) ?? 0) + 1);
  let variance = n * (n - 1) * (2 * n + 5);
  for (const size of ties.values()) variance -= size * (size - 1) * (2 * size + 5);
  variance /= 18;
  if (variance <= 0 || !s) return { p: 1, direction: 0 };
  const z = (Math.abs(s) - 1) / Math.sqrt(variance);
  return { p: 2 * (1 - normal(z)), direction: Math.sign(s) };
}
// The normal distribution, by Abramowitz and Stegun 26.2.17 (error below 1e-7).
function normal(z: number): number {
  const k = 1 / (1 + 0.2316419 * z);
  const tail = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)
    * k * (0.319381530 + k * (-0.356563782 + k * (1.781477937 + k * (-1.821255978 + k * 1.330274429))));
  return 1 - tail;
}
