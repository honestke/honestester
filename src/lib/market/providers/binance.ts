import type { Bar, Timeframe } from "../types";

/**
 * Binance public spot market data (no key, read-only).
 * Endpoint: https://data-api.binance.vision, Binance's market-data-only host.
 * Credit "Binance" wherever the data is shown.
 */
const BASE = "https://data-api.binance.vision";
const PAGE = 1000;

type Raw = [number, string, string, string, string, string, ...unknown[]];

export function parseKlines(raw: Raw[]): Bar[] {
  return raw.map((k) => ({ time: k[0], open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }));
}

/** Bars with open time in [from, to), paging forward. */
export async function binanceBars(symbol: string, tf: Timeframe, from: number, to: number, fetchImpl: typeof fetch = fetch): Promise<Bar[]> {
  const out: Bar[] = [];
  let start = from;
  for (let page = 0; page < 20 && start < to; page++) {
    const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${tf}&startTime=${start}&endTime=${to - 1}&limit=${PAGE}`;
    const res = await fetchImpl(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`Binance returned ${res.status}`);
    const bars = parseKlines((await res.json()) as Raw[]);
    if (!bars.length) break;
    out.push(...bars);
    start = bars[bars.length - 1].time + 1;
    if (bars.length < PAGE) break;
  }
  return out.filter((b) => b.time >= from && b.time < to);
}
