import { TF_MS, candleStart, type Bar, type Instrument, type Timeframe } from "../types";

/**
 * Deterministic SAMPLE data. Prices are a seeded function of time, so any
 * range at any timeframe is reproducible and neighbouring candles join up.
 * It is NOT market data and the UI always labels it as sample.
 */

function hash(seed: number, n: number): number {
  let h = (seed ^ Math.imul(n | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296; // [0, 1)
}

function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash(seed, i) * 2 - 1;
  const b = hash(seed, i + 1) * 2 - 1;
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

const DAY = 86_400_000;
const OCTAVES = [5 * 60_000, 20 * 60_000, 3_600_000, 4 * 3_600_000, 16 * 3_600_000, 2.7 * DAY, 11 * DAY, 45 * DAY, 180 * DAY, 720 * DAY];

function seedOf(id: string): number {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Sample price of an instrument at time t. */
export function samplePrice(inst: Instrument, t: number): number {
  const seed = seedOf(inst.id);
  let logp = 0;
  OCTAVES.forEach((p, k) => {
    // Brownian-like scaling: moves over a period p grow with sqrt(p).
    const amp = inst.sampleVol * Math.sqrt(p / DAY) * 0.55;
    logp += amp * valueNoise(seed + k * 7919, t / p);
  });
  return inst.sampleBase * Math.exp(logp);
}

/** Forex, metals, indices and energy close from Friday 21:00 to Sunday 21:00 UTC. Crypto trades 24/7. */
export function marketOpen(inst: Instrument, t: number): boolean {
  if (inst.assetClass === "crypto") return true;
  const d = new Date(t);
  const day = d.getUTCDay();
  const h = d.getUTCHours();
  if (day === 6) return false;
  if (day === 5 && h >= 21) return false;
  if (day === 0 && h < 21) return false;
  return true;
}

const round = (p: number, digits: number) => Number(p.toFixed(digits));

/** Sample bars with open time in [from, to). */
export function sampleBars(inst: Instrument, tf: Timeframe, from: number, to: number): Bar[] {
  const ms = TF_MS[tf];
  const out: Bar[] = [];
  const steps = 12;
  let first = candleStart(from, tf);
  if (first < from) first += ms;
  for (let t = first; t < to; t += ms) {
    if (ms < DAY && !marketOpen(inst, t)) continue;
    if (tf === "1d" && inst.assetClass !== "crypto" && [0, 6].includes(new Date(t).getUTCDay())) continue;
    const open = samplePrice(inst, t);
    const close = samplePrice(inst, t + ms);
    let high = Math.max(open, close);
    let low = Math.min(open, close);
    for (let i = 1; i < steps; i++) {
      const p = samplePrice(inst, t + (ms * i) / steps);
      if (p > high) high = p;
      if (p < low) low = p;
    }
    const range = (high - low) / open;
    out.push({
      time: t,
      open: round(open, inst.digits),
      high: round(high, inst.digits),
      low: round(low, inst.digits),
      close: round(close, inst.digits),
      volume: Math.round(1000 * (1 + range / (inst.sampleVol || 0.01)) * Math.sqrt(ms / 60_000)),
      spread: inst.pip * (inst.assetClass === "forex" ? 1.2 : 2),
    });
  }
  return out;
}
