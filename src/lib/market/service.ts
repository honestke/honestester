import "server-only";
import { completeAt, partialCandle, validateBars } from "./candles";
import { getInstrument } from "./instruments";
import { binanceBars } from "./providers/binance";
import { oandaBars, oandaConfigured } from "./providers/oanda";
import { sampleBars } from "./providers/sample";
import { TF_MS, type Bar, type Instrument, type ProviderId, type Timeframe } from "./types";

export interface SourceInfo {
  id: ProviderId;
  label: string;
  sample: boolean;
}

export function sourceFor(inst: Instrument): SourceInfo {
  if (inst.sources.binance) return { id: "binance", label: "Binance public market data", sample: false };
  if (inst.sources.oanda && oandaConfigured()) return { id: "oanda", label: "OANDA", sample: false };
  return { id: "sample", label: "Sample data (not real prices)", sample: true };
}

// ---- chunk cache --------------------------------------------------------
// History is fetched in fixed chunks of CHUNK candles so repeated requests
// reuse the same pieces. Chunks entirely in the past never change, so they
// are kept for hours; the chunk containing "now" is kept briefly.

const CHUNK = 500;
const MAX_ENTRIES = 600;
const cache = new Map<string, { bars: Bar[]; expires: number }>();
const inflight = new Map<string, Promise<Bar[]>>();

function remember(key: string, bars: Bar[], ttl: number) {
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  cache.set(key, { bars, expires: Date.now() + ttl });
}

async function fetchRange(inst: Instrument, src: SourceInfo, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
  if (src.id === "binance") return binanceBars(inst.sources.binance!, tf, from, to);
  if (src.id === "oanda") return oandaBars(inst.sources.oanda!, tf, from, to);
  return sampleBars(inst, tf, from, to);
}

async function chunk(inst: Instrument, src: SourceInfo, tf: Timeframe, index: number): Promise<Bar[]> {
  const span = CHUNK * TF_MS[tf];
  const from = index * span;
  const to = from + span;
  const key = `${src.id}:${inst.id}:${tf}:${index}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.bars;
  const pending = inflight.get(key);
  if (pending) return pending;
  const p = (async () => {
    const raw = await fetchRange(inst, src, tf, from, Math.min(to, Date.now()));
    const { bars } = validateBars(raw, tf, Infinity);
    const settled = to + TF_MS[tf] < Date.now();
    remember(key, bars, settled ? 6 * 3_600_000 : 30_000);
    return bars;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** Bars with open time in [from, to). */
export async function getBars(inst: Instrument, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
  const src = sourceFor(inst);
  const span = CHUNK * TF_MS[tf];
  const out: Bar[] = [];
  for (let i = Math.floor(from / span); i * span < to; i++) {
    for (const b of await chunk(inst, src, tf, i)) if (b.time >= from && b.time < to) out.push(b);
  }
  return out;
}

export interface BarsQuery {
  symbol: string;
  tf: Timeframe;
  /** Replay clock: nothing that ends after this time is returned. */
  until: number;
  /** Only bars that open after this time (for incremental replay steps). */
  after?: number;
  limit: number;
  /** Lower timeframe used to build the unfinished current candle. */
  base?: Timeframe;
}

export interface BarsResult {
  instrument: Instrument;
  tf: Timeframe;
  source: SourceInfo;
  until: number;
  bars: Bar[];
  partial: Bar | null;
}

export interface StepQuery {
  symbol: string;
  tf: Timeframe;
  /** Step size; must not be larger than tf. */
  base: Timeframe;
  /** Current replay clock. */
  from: number;
  /** Open time of the last complete chart candle the client has. */
  after: number;
  /** How many base candles to advance (1 = one step). */
  count: number;
}

export interface StepResult extends BarsResult {
  /** Base candles that closed during this step, oldest first (for order fills). */
  stepBars: Bar[];
}

/**
 * Moves the replay clock forward by `count` base candles that exist (closed
 * markets are skipped) and returns what became visible. Nothing after the
 * new clock is returned.
 */
export async function stepForward(q: StepQuery): Promise<StepResult> {
  const inst = getInstrument(q.symbol);
  if (!inst) throw new Error("Unknown instrument");
  const baseMs = TF_MS[q.base];
  const horizon = Math.min(Date.now(), q.from + 21 * 86_400_000);
  const stepBars: Bar[] = [];
  let cursor = q.from;
  while (stepBars.length < q.count && cursor < horizon) {
    const to = Math.min(horizon, cursor + CHUNK * baseMs);
    for (const b of await getBars(inst, q.base, cursor, to)) {
      if (b.time >= q.from && b.time + baseMs <= Date.now()) stepBars.push(b);
      if (stepBars.length >= q.count) break;
    }
    cursor = to;
  }
  if (!stepBars.length) {
    return { instrument: inst, tf: q.tf, source: sourceFor(inst), until: q.from, bars: [], partial: null, stepBars };
  }
  const until = stepBars[stepBars.length - 1].time + baseMs;
  const r = await barsUntil({ symbol: q.symbol, tf: q.tf, until, after: q.after, limit: 2000, base: q.base });
  return { ...r, stepBars };
}

/**
 * The anti-lookahead gate. Returns complete candles that closed at or before
 * `until`, plus the unfinished current candle built only from base candles
 * that closed by `until`. Never returns data from after `until`.
 */
export async function barsUntil(q: BarsQuery): Promise<BarsResult> {
  const inst = getInstrument(q.symbol);
  if (!inst) throw new Error("Unknown instrument");
  const ms = TF_MS[q.tf];
  const until = Math.min(q.until, Date.now());
  const source = sourceFor(inst);

  let bars: Bar[] = [];
  if (q.after !== undefined) {
    bars = completeAt(await getBars(inst, q.tf, q.after + 1, until), q.tf, until);
    bars = bars.slice(-q.limit);
  } else {
    // Walk back chunk by chunk until we have `limit` complete candles (markets close at weekends).
    let to = until;
    for (let tries = 0; tries < 12 && bars.length < q.limit; tries++) {
      const from = to - q.limit * ms;
      bars = [...completeAt(await getBars(inst, q.tf, from, to), q.tf, until), ...bars];
      to = from;
    }
    bars = bars.slice(-q.limit);
  }

  let partial: Bar | null = null;
  if (q.base && TF_MS[q.base] < ms) {
    const start = Math.floor(until / ms) * ms;
    if (start < until) {
      const base = await getBars(inst, q.base, start, until);
      partial = partialCandle(base, q.base, q.tf, until);
    }
  }
  return { instrument: inst, tf: q.tf, source, until, bars, partial };
}
