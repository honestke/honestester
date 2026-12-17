import type { Bar, Timeframe } from "../types";

/**
 * OANDA v20 REST API (documented, authorised access).
 * Needs a personal access token from an OANDA account; a free practice
 * (demo) account is enough. Server-side only: the token never reaches the browser.
 *
 *   OANDA_API_TOKEN   personal access token
 *   OANDA_ENV         "practice" (default) or "live"
 */
const HOSTS = { practice: "https://api-fxpractice.oanda.com", live: "https://api-fxtrade.oanda.com" };
const GRANULARITY: Record<Timeframe, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1d": "D", "1w": "W" };
const MAX = 5000;

export function oandaConfigured(): boolean {
  return !!process.env.OANDA_API_TOKEN;
}

interface RawCandle {
  complete: boolean;
  volume: number;
  time: string; // UNIX seconds with fraction, as requested
  mid?: { o: string; h: string; l: string; c: string };
  bid?: { o: string; c: string };
  ask?: { o: string; c: string };
}

export function parseCandles(candles: RawCandle[]): Bar[] {
  const out: Bar[] = [];
  for (const c of candles) {
    if (!c.complete || !c.mid) continue;
    const bar: Bar = {
      time: Math.round(Number(c.time) * 1000),
      open: +c.mid.o,
      high: +c.mid.h,
      low: +c.mid.l,
      close: +c.mid.c,
      volume: c.volume,
    };
    if (c.bid && c.ask) bar.spread = ((+c.ask.o - +c.bid.o) + (+c.ask.c - +c.bid.c)) / 2;
    out.push(bar);
  }
  return out;
}

/** Complete bars with open time in [from, to). */
export async function oandaBars(instrument: string, tf: Timeframe, from: number, to: number, fetchImpl: typeof fetch = fetch): Promise<Bar[]> {
  const token = process.env.OANDA_API_TOKEN;
  if (!token) throw new Error("OANDA is not configured");
  const host = process.env.OANDA_ENV === "live" ? HOSTS.live : HOSTS.practice;
  const out: Bar[] = [];
  let start = from;
  for (let page = 0; page < 20 && start < to; page++) {
    const q = new URLSearchParams({
      price: "MBA",
      granularity: GRANULARITY[tf],
      from: String(start / 1000),
      count: String(MAX),
      dailyAlignment: "0",
      alignmentTimezone: "UTC",
      weeklyAlignment: "Monday",
    });
    const res = await fetchImpl(`${host}/v3/instruments/${instrument}/candles?${q}`, {
      headers: { Authorization: `Bearer ${token}`, "Accept-Datetime-Format": "UNIX" },
    });
    if (res.status === 400 && out.length) break; // range past available data
    if (!res.ok) throw new Error(`OANDA returned ${res.status}`);
    const json = (await res.json()) as { candles: RawCandle[] };
    const bars = parseCandles(json.candles ?? []);
    if (!bars.length) break;
    out.push(...bars);
    start = bars[bars.length - 1].time + 1;
    if ((json.candles ?? []).length < MAX || start >= to) break;
  }
  return out.filter((b) => b.time >= from && b.time < to);
}
