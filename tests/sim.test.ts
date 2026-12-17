import { describe, expect, it } from "vitest";
import { computeStats, monteCarlo, sessionOf } from "../src/lib/analytics/stats";
import type { Bar } from "../src/lib/market/types";
import {
  DEFAULT_SIM_SETTINGS,
  SimError,
  advance,
  advanceAll,
  cancelOrder,
  closePosition,
  createSim,
  equity,
  freeMargin,
  observe,
  submitOrder,
  unitsForRisk,
  usedMargin,
  type SimSettings,
} from "../src/lib/sim/engine";

const H = 3_600_000;
const T0 = Date.UTC(2025, 2, 4, 8);
const bar = (i: number, o: number, h: number, l: number, c: number, spread = 0): Bar => ({ time: T0 + i * H, open: o, high: h, low: l, close: c, volume: 1, spread });
const free: SimSettings = {
  ...DEFAULT_SIM_SETTINGS,
  commission: { forex: 0, metal: 0, index: 0, energy: 0, crypto: 0 },
  defaultSpreadPips: { forex: 0, metal: 0, index: 0, energy: 0, crypto: 0 },
};

function start(price = 1.1, settings = free) {
  return observe(createSim(T0, settings), "EURUSD", bar(-1, price, price, price, price), H);
}

describe("market orders", () => {
  it("fills at the ask with spread and closes at the bid", () => {
    let s = observe(createSim(T0, free), "EURUSD", bar(-1, 1.1, 1.1, 1.1, 1.1, 0.0002), H);
    s = submitOrder(s, { instrument: "EURUSD", side: 1, type: "market", units: 100_000 });
    expect(s.positions[0].entryPrice).toBeCloseTo(1.1001, 10);
    s = closePosition(s, s.positions[0].id);
    expect(s.trades[0].exitPrice).toBeCloseTo(1.0999, 10);
    expect(s.trades[0].pnl).toBeCloseTo(-20, 6); // 2 pips on one lot
    expect(s.trades[0].source).toBe("simulated");
  });

  it("rounds size to the instrument step and rejects tiny sizes", () => {
    const s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 12_345 });
    expect(s.positions[0].units).toBe(12_000);
    expect(() => submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 500 })).toThrow(SimError);
  });

  it("refuses orders that need more margin than is free", () => {
    // 30:1 leverage on 10,000 USD allows about 272,000 EUR notional at 1.1.
    expect(() => submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 300_000 })).toThrow(/margin/);
    const s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 100_000 });
    expect(usedMargin(s)).toBeCloseTo((1.1 * 100_000) / 30, 6);
    expect(freeMargin(s)).toBeCloseTo(10_000 - (1.1 * 100_000) / 30, 6);
  });
});

describe("stops and targets", () => {
  it("assumes the stop filled first when one bar reaches both", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 10_000, stop: 1.095, target: 1.105 });
    s = advance(s, "EURUSD", bar(0, 1.1, 1.11, 1.09, 1.1), H);
    expect(s.trades[0].reason).toBe("stop");
    expect(s.trades[0].exitPrice).toBe(1.095);
  });

  it("fills at the open when the bar gaps through the stop", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 10_000, stop: 1.095 });
    s = advance(s, "EURUSD", bar(0, 1.09, 1.092, 1.085, 1.088), H);
    expect(s.trades[0].exitPrice).toBe(1.09);
  });

  it("takes profit and records R, MAE and MFE", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: -1, type: "market", units: 10_000, stop: 1.11, target: 1.08 });
    s = advance(s, "EURUSD", bar(0, 1.1, 1.104, 1.095, 1.097), H);
    s = advance(s, "EURUSD", bar(1, 1.097, 1.098, 1.079, 1.08), H);
    const t = s.trades[0];
    expect(t.reason).toBe("target");
    expect(t.pnl).toBeCloseTo(200, 6);
    expect(t.r).toBeCloseTo(2, 6);
    expect(t.mae).toBeCloseTo(0.004, 10);
    expect(t.mfe).toBeCloseTo(0.005, 10);
  });
});

describe("pending orders", () => {
  it("fills a buy limit at its price, or at the open after a gap down", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "limit", units: 10_000, price: 1.095 });
    s = advance(s, "EURUSD", bar(0, 1.1, 1.1, 1.094, 1.096), H);
    expect(s.positions[0].entryPrice).toBe(1.095);
    let g = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "limit", units: 10_000, price: 1.095 });
    g = advance(g, "EURUSD", bar(0, 1.09, 1.092, 1.088, 1.091), H);
    expect(g.positions[0].entryPrice).toBe(1.09);
  });

  it("fills a sell stop and checks only its stop-loss in the fill bar", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: -1, type: "stop", units: 10_000, price: 1.095, stop: 1.099, target: 1.09 });
    // This bar crosses the entry, the target AND the stop. We cannot know the order, so assume the worst.
    s = advance(s, "EURUSD", bar(0, 1.1, 1.1, 1.089, 1.092), H);
    expect(s.trades[0].reason).toBe("stop");
  });

  it("validates which side of the market pending orders sit on, and cancels", () => {
    expect(() => submitOrder(start(), { instrument: "EURUSD", side: 1, type: "limit", units: 10_000, price: 1.2 })).toThrow(/below/);
    expect(() => submitOrder(start(), { instrument: "EURUSD", side: 1, type: "stop", units: 10_000, price: 1.0 })).toThrow(/above/);
    let s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "limit", units: 10_000, price: 1.09 });
    s = cancelOrder(s, s.orders[0].id);
    expect(s.orders).toHaveLength(0);
    expect(s.events.map((e) => e.type)).toEqual(["order-placed", "order-cancelled"]);
  });
});

describe("costs, currency and risk", () => {
  it("converts JPY P&L to USD", () => {
    let s = observe(createSim(T0, free), "USDJPY", bar(-1, 150, 150, 150, 150), H);
    s = submitOrder(s, { instrument: "USDJPY", side: 1, type: "market", units: 100_000, target: 151 });
    s = advance(s, "USDJPY", bar(0, 150, 151.2, 149.9, 151), H);
    expect(s.trades[0].pnl).toBeCloseTo((1 * 100_000) / 151, 6);
  });

  it("risk sizing loses the chosen percentage at the stop, commission included", () => {
    let s = start(1.1, DEFAULT_SIM_SETTINGS);
    const units = unitsForRisk(s, "EURUSD", 1.1 + 0.00006, 1.095, 1);
    s = submitOrder(s, { instrument: "EURUSD", side: 1, type: "market", units, stop: 1.095 });
    s = advance(s, "EURUSD", bar(0, 1.1, 1.1, 1.09, 1.092, 0.00012), H);
    expect(s.trades[0].pnl).toBeGreaterThan(-100.5);
    expect(s.trades[0].pnl).toBeLessThan(-94); // size is rounded down to 1,000-unit steps
  });

  it("stops out when equity falls below half the used margin", () => {
    let s = submitOrder(start(), { instrument: "EURUSD", side: 1, type: "market", units: 270_000 });
    s = advance(s, "EURUSD", bar(0, 1.1, 1.1, 1.07, 1.075), H);
    expect(s.trades[0].reason).toBe("stop-out");
    expect(s.positions).toHaveLength(0);
    expect(s.events.some((e) => e.type === "stop-out")).toBe(true);
  });

  it("is deterministic across markets", () => {
    const run = () => {
      let s = observe(start(), "XAUUSD", { time: T0 - H, open: 2300, high: 2300, low: 2300, close: 2300, volume: 1 }, H);
      s = submitOrder(s, { instrument: "XAUUSD", side: 1, type: "market", units: 2, stop: 2290 });
      s = submitOrder(s, { instrument: "EURUSD", side: -1, type: "limit", units: 10_000, price: 1.102 });
      return advanceAll(s, [
        { instrument: "XAUUSD", bar: { time: T0, open: 2300, high: 2305, low: 2289, close: 2295, volume: 1 }, barMs: H },
        { instrument: "EURUSD", bar: bar(0, 1.1, 1.103, 1.099, 1.101), barMs: H },
      ], T0 + H);
    };
    expect(run()).toEqual(run());
    // Gold stopped out (-20); the EUR sell limit filled at 1.102 and shows +10 at the 1.101 close.
    expect(equity(run())).toBeCloseTo(10_000 - 20 + 10, 6);
  });
});

describe("analytics", () => {
  const t = (pnl: number, hour: number, instrument = "EURUSD", r: number | null = null) => ({ instrument, side: 1 as const, entryTime: Date.UTC(2025, 2, 3, hour), exitTime: Date.UTC(2025, 2, 3, hour + 1), pnl, r });

  it("computes the core statistics and breakdowns", () => {
    const s = computeStats([t(100, 8, "EURUSD", 2), t(-50, 9, "EURUSD", -1), t(-50, 13, "XAUUSD", -1), t(200, 17, "XAUUSD", 4)], 1000);
    expect(s).toMatchObject({ trades: 4, wins: 2, winRate: 50, netPnl: 200, profitFactor: 3, maxDrawdown: 100, longestLosingStreak: 2, avgR: 1 });
    expect(s.bySession.find((b) => b.key === "London")).toMatchObject({ trades: 2, pnl: 50 });
    expect(s.byInstrument.find((b) => b.key === "XAUUSD")?.pnl).toBe(150);
    expect(sessionOf(Date.UTC(2025, 0, 1, 3))).toBe("Asia");
  });

  it("Monte Carlo is reproducible with a seed", () => {
    const pnls = [100, -50, -50, 200, -30, 80];
    const a = monteCarlo(pnls, 1000, 500, 7)!;
    expect(monteCarlo(pnls, 1000, 500, 7)).toEqual(a);
    expect(a.finalEquity.p5).toBeLessThanOrEqual(a.finalEquity.p50);
    expect(a.finalEquity.p50).toBeLessThanOrEqual(a.finalEquity.p95);
    expect(monteCarlo([1], 1000)).toBeNull();
  });
});
