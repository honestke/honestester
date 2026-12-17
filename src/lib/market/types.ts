/**
 * Normalised market data model. Every provider converts to these types.
 *
 * Timestamps are UTC milliseconds since the Unix epoch and mark the OPEN of a
 * candle. A candle covering [time, time + tfMs) is "complete" once the replay
 * clock reaches time + tfMs.
 */

export type AssetClass = "forex" | "metal" | "index" | "energy" | "crypto";

export type ProviderId = "oanda" | "binance" | "sample";

export interface Instrument {
  /** Our symbol, e.g. "EURUSD", "XAUUSD", "NAS100", "BTCUSDT". */
  id: string;
  name: string;
  assetClass: AssetClass;
  /** Currency prices are quoted in (P&L is in this currency before conversion). */
  quote: string;
  /** Decimal places to display. */
  digits: number;
  /** Size of one pip/point, for display and pip-based tools. */
  pip: number;
  /** Units in one standard lot (100,000 for FX). 1 for CFDs and crypto. */
  lotSize: number;
  /** Smallest tradable size step, in units. */
  unitStep: number;
  /** Maximum leverage allowed in simulation (margin = notional / leverage). */
  leverage: number;
  /** Symbol at each real provider that carries it. */
  sources: Partial<Record<Exclude<ProviderId, "sample">, string>>;
  /** Rough price level, used only by the sample data generator. */
  sampleBase: number;
  /** Rough daily volatility as a fraction, used only by the sample generator. */
  sampleVol: number;
}

export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Average bid/ask spread over the bar, in price units, when the provider supplies it. */
  spread?: number;
}

export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d", "1w"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const MIN = 60_000;
export const TF_MS: Record<Timeframe, number> = {
  "1m": MIN,
  "5m": 5 * MIN,
  "15m": 15 * MIN,
  "30m": 30 * MIN,
  "1h": 60 * MIN,
  "4h": 240 * MIN,
  "1d": 1440 * MIN,
  "1w": 10080 * MIN,
};

export const isTimeframe = (s: string): s is Timeframe => (TIMEFRAMES as readonly string[]).includes(s);

/**
 * Start of the candle containing `t`. Weekly candles start on Monday 00:00 UTC
 * (the epoch was a Thursday, so they are offset by 4 days).
 */
export function candleStart(t: number, tf: Timeframe): number {
  const ms = TF_MS[tf];
  if (tf === "1w") {
    const offset = 4 * TF_MS["1d"];
    return Math.floor((t - offset) / ms) * ms + offset;
  }
  return Math.floor(t / ms) * ms;
}
