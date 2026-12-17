import { TF_MS, candleStart, type Bar, type Timeframe } from "./types";

export interface ValidationReport {
  ok: boolean;
  /** Bars kept after dropping invalid and duplicate ones. */
  bars: Bar[];
  dropped: { index: number; reason: string }[];
  /** Missing intervals longer than `gapFactor` candles (weekends are normal for most markets). */
  gaps: { from: number; to: number; missing: number }[];
}

const finite = (n: number) => typeof n === "number" && Number.isFinite(n);

/**
 * Checks and cleans a candle series: sorts by time, drops duplicates,
 * unaligned or invalid timestamps, and malformed prices, and reports gaps.
 */
export function validateBars(input: Bar[], tf: Timeframe, gapFactor = 1): ValidationReport {
  const ms = TF_MS[tf];
  const dropped: ValidationReport["dropped"] = [];
  const indexed = input.map((b, index) => ({ b, index })).sort((x, y) => x.b.time - y.b.time);
  const bars: Bar[] = [];
  let last = -Infinity;
  for (const { b, index } of indexed) {
    let reason: string | null = null;
    if (!finite(b.time) || b.time < Date.UTC(1990, 0, 1) || b.time > Date.UTC(2100, 0, 1)) reason = "invalid timestamp";
    else if (candleStart(b.time, tf) !== b.time) reason = "timestamp not aligned to timeframe";
    else if (b.time === last) reason = "duplicate bar";
    else if (![b.open, b.high, b.low, b.close].every((p) => finite(p) && p > 0)) reason = "non-positive or missing price";
    else if (b.high < Math.max(b.open, b.close) || b.low > Math.min(b.open, b.close) || b.high < b.low) reason = "high/low inconsistent with open/close";
    else if (!finite(b.volume) || b.volume < 0) reason = "invalid volume";
    if (reason) {
      dropped.push({ index, reason });
      continue;
    }
    bars.push(b);
    last = b.time;
  }
  const gaps: ValidationReport["gaps"] = [];
  for (let i = 1; i < bars.length; i++) {
    const missing = Math.round((bars[i].time - bars[i - 1].time) / ms) - 1;
    if (missing > gapFactor) gaps.push({ from: bars[i - 1].time + ms, to: bars[i].time, missing });
  }
  return { ok: dropped.length === 0, bars, dropped, gaps };
}

/** Combines consecutive bars into one candle. Input must be sorted and non-empty. */
export function combine(bars: Bar[], time: number): Bar {
  let high = -Infinity;
  let low = Infinity;
  let volume = 0;
  let spreadSum = 0;
  let spreadN = 0;
  for (const b of bars) {
    if (b.high > high) high = b.high;
    if (b.low < low) low = b.low;
    volume += b.volume;
    if (b.spread !== undefined) {
      spreadSum += b.spread;
      spreadN++;
    }
  }
  const out: Bar = { time, open: bars[0].open, high, low, close: bars[bars.length - 1].close, volume };
  if (spreadN) out.spread = spreadSum / spreadN;
  return out;
}

/** Builds `tf` candles from lower-timeframe bars. Only full groups of input are used; nothing is invented. */
export function aggregate(bars: Bar[], tf: Timeframe): Bar[] {
  const out: Bar[] = [];
  let group: Bar[] = [];
  let groupStart = NaN;
  for (const b of bars) {
    const start = candleStart(b.time, tf);
    if (start !== groupStart && group.length) {
      out.push(combine(group, groupStart));
      group = [];
    }
    groupStart = start;
    group.push(b);
  }
  if (group.length) out.push(combine(group, groupStart));
  return out;
}

/**
 * The unfinished `tf` candle at replay time `now`, built ONLY from base bars
 * that have fully closed by `now`. Returns null if none have closed yet.
 */
export function partialCandle(baseBars: Bar[], baseTf: Timeframe, tf: Timeframe, now: number): Bar | null {
  const start = candleStart(now, tf);
  const baseMs = TF_MS[baseTf];
  const elapsed = baseBars.filter((b) => b.time >= start && b.time + baseMs <= now);
  return elapsed.length ? combine(elapsed, start) : null;
}

/** Bars of timeframe `tf` that are complete at replay time `now`. */
export function completeAt(bars: Bar[], tf: Timeframe, now: number): Bar[] {
  const ms = TF_MS[tf];
  return bars.filter((b) => b.time + ms <= now);
}
