import { describe, expect, it } from "vitest";
import { aggregate, completeAt, partialCandle, validateBars } from "../src/lib/market/candles";
import { INSTRUMENTS, getInstrument, toUsdRate } from "../src/lib/market/instruments";
import { parseCandles } from "../src/lib/market/providers/oanda";
import { marketOpen, sampleBars } from "../src/lib/market/providers/sample";
import { barsUntil } from "../src/lib/market/service";
import { TF_MS, candleStart, type Bar } from "../src/lib/market/types";

const M = 60_000;
const T0 = Date.UTC(2025, 2, 4, 10, 0); // a Tuesday
const bar = (time: number, o: number, h: number, l: number, c: number, v = 1): Bar => ({ time, open: o, high: h, low: l, close: c, volume: v });

describe("timestamps", () => {
  it("aligns weekly candles to Monday 00:00 UTC", () => {
    const w = candleStart(T0, "1w");
    expect(new Date(w).getUTCDay()).toBe(1);
    expect(new Date(w).toISOString()).toBe("2025-03-03T00:00:00.000Z");
  });
});

describe("validation", () => {
  it("drops duplicates, unaligned and malformed bars, and reports gaps", () => {
    const r = validateBars(
      [
        bar(T0, 1, 2, 0.5, 1.5),
        bar(T0, 1, 2, 0.5, 1.5), // duplicate
        bar(T0 + M, 1, 0.9, 0.8, 1), // high below open
        bar(T0 + 2 * M + 5, 1, 2, 0.5, 1), // unaligned
        bar(T0 + 3 * M, NaN, 2, 0.5, 1), // missing price
        bar(T0 + 6 * M, 1, 2, 0.5, 1),
      ],
      "1m",
    );
    expect(r.bars.map((b) => b.time)).toEqual([T0, T0 + 6 * M]);
    expect(r.dropped.map((d) => d.reason)).toEqual(["duplicate bar", "high/low inconsistent with open/close", "timestamp not aligned to timeframe", "non-positive or missing price"]);
    expect(r.gaps).toEqual([{ from: T0 + M, to: T0 + 6 * M, missing: 5 }]);
  });
});

describe("higher-timeframe candles", () => {
  const ones = Array.from({ length: 60 }, (_, i) => bar(T0 + i * M, 100 + i, 101 + i, 99 + i, 100.5 + i, 2));

  it("aggregates lower-timeframe bars", () => {
    const fifteens = aggregate(ones, "15m");
    expect(fifteens).toHaveLength(4);
    expect(fifteens[0]).toEqual({ time: T0, open: 100, high: 115, low: 99, close: 114.5, volume: 30 });
  });

  it("builds the unfinished candle only from bars that have closed (no look-ahead)", () => {
    const now = T0 + 7 * M + 30_000; // 7.5 minutes in
    const p = partialCandle(ones, "1m", "1h", now)!;
    expect(p.time).toBe(T0);
    expect(p.close).toBe(106.5); // the 7th one-minute bar (index 6) closed at 10:07
    expect(p.high).toBe(107);
    expect(partialCandle(ones, "1m", "1h", T0 + 30_000)).toBeNull();
  });

  it("completeAt keeps only candles that have fully closed", () => {
    expect(completeAt(ones, "1m", T0 + 3 * M).map((b) => b.time)).toEqual([T0, T0 + M, T0 + 2 * M]);
  });
});

describe("sample data", () => {
  const eur = getInstrument("EURUSD")!;

  it("is deterministic and candles join up", () => {
    const a = sampleBars(eur, "1h", T0, T0 + 24 * 3_600_000);
    const b = sampleBars(eur, "1h", T0, T0 + 24 * 3_600_000);
    expect(a).toEqual(b);
    for (let i = 1; i < a.length; i++) expect(a[i].open).toBeCloseTo(a[i - 1].close, 4);
    expect(validateBars(a, "1h").ok).toBe(true);
  });

  it("closes forex at the weekend but not crypto", () => {
    const sat = Date.UTC(2025, 2, 8, 12);
    expect(marketOpen(eur, sat)).toBe(false);
    expect(marketOpen(getInstrument("BTCUSDT")!, sat)).toBe(true);
    expect(sampleBars(eur, "1h", sat, sat + 3_600_000)).toEqual([]);
  });

  it("produces valid bars for every instrument and timeframe", () => {
    for (const inst of INSTRUMENTS) {
      for (const tf of ["5m", "4h", "1d"] as const) {
        const bars = sampleBars(inst, tf, T0, T0 + 50 * TF_MS[tf]);
        expect(validateBars(bars, tf, Infinity).ok, `${inst.id} ${tf}`).toBe(true);
      }
    }
  });
});

describe("anti-lookahead gate", () => {
  it("never returns a candle that ends after the replay time", async () => {
    const until = T0 + 37 * M + 12_000;
    const r = await barsUntil({ symbol: "GBPUSD", tf: "15m", until, limit: 300, base: "1m" });
    expect(r.source.sample).toBe(true);
    expect(r.bars.length).toBe(300);
    for (const b of r.bars) expect(b.time + 15 * M).toBeLessThanOrEqual(until);
    expect(r.partial!.time).toBe(T0 + 30 * M);
    // Partial built from the 1m bars 10:30 .. 10:36 only.
    const ones = sampleBars(getInstrument("GBPUSD")!, "1m", T0 + 30 * M, T0 + 37 * M);
    expect(r.partial!.close).toBe(ones[ones.length - 1].close);
  });

  it("returns only bars after `after` in incremental mode", async () => {
    const until = T0 + 3_600_000;
    const r = await barsUntil({ symbol: "EURUSD", tf: "5m", until, after: T0 + 30 * M, limit: 100 });
    expect(r.bars.map((b) => (b.time - T0) / M)).toEqual([35, 40, 45, 50, 55]);
  });
});

describe("providers and conversion", () => {
  it("parses OANDA candles, skipping incomplete ones, with spread from bid/ask", () => {
    const bars = parseCandles([
      { complete: true, volume: 10, time: "1741082400.000000000", mid: { o: "1.1", h: "1.2", l: "1.0", c: "1.15" }, bid: { o: "1.0999", c: "1.1499" }, ask: { o: "1.1001", c: "1.1501" } },
      { complete: false, volume: 3, time: "1741086000.000000000", mid: { o: "1.15", h: "1.2", l: "1.1", c: "1.12" } },
    ]);
    expect(bars).toHaveLength(1);
    expect(bars[0].time).toBe(1741082400000);
    expect(bars[0].spread).toBeCloseTo(0.0002, 10);
  });

  it("converts P&L currency to USD", () => {
    expect(toUsdRate(getInstrument("EURUSD")!, 1.1)).toBe(1);
    expect(toUsdRate(getInstrument("USDJPY")!, 150)).toBeCloseTo(1 / 150, 12);
    expect(toUsdRate(getInstrument("GER40")!, 18000)).toBe(1.08);
  });
});

describe("replay step", () => {
  it("advances over the weekend and reveals nothing beyond the new clock", async () => {
    const { stepForward } = await import("../src/lib/market/service");
    const fri = Date.UTC(2025, 2, 7, 20, 0); // Friday 20:00, market closes at 21:00
    const r = await stepForward({ symbol: "EURUSD", tf: "1h", base: "15m", from: fri, after: fri - H1, count: 6 });
    expect(r.stepBars).toHaveLength(6);
    // Four 15m candles on Friday, then the market reopens Sunday 21:00.
    expect(new Date(r.stepBars[4].time).toISOString()).toBe("2025-03-09T21:00:00.000Z");
    expect(r.until).toBe(r.stepBars[5].time + 15 * M);
    for (const b of r.bars) expect(b.time + H1).toBeLessThanOrEqual(r.until);
    expect(r.partial!.time).toBe(Date.UTC(2025, 2, 9, 21));
    expect(r.partial!.close).toBe(r.stepBars[5].close);
  });
});
const H1 = 3_600_000;
