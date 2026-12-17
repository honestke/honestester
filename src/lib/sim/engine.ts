import { getInstrument, toUsdRate } from "../market/instruments";
import type { AssetClass, Bar, Instrument } from "../market/types";

/**
 * Deterministic paper-trading engine for replay sessions.
 *
 * Pure functions over a plain SimState: the same data, actions and settings
 * always give the same result. All money is in USD (the account currency).
 *
 * Fill model (documented simplification; OHLC bars do not reveal the order
 * of prices inside a bar):
 * - Bar prices are mid prices. Buys fill at the ask (mid + half spread),
 *   sells at the bid (mid - half spread). The spread comes from the data when
 *   the provider supplies it, otherwise from settings.
 * - Market orders fill at the last known quote plus slippage.
 * - Limit orders fill at their price, or at the bar open if it gapped past them.
 *   Stop entry orders fill at their price plus slippage, or at the open if gapped.
 * - Orders fill in full (no partial fills).
 * - Stop-loss and take-profit: if one bar reaches both, the STOP is assumed to
 *   fill first. A bar that opens beyond a level fills at the open.
 * - On the bar an order fills, only its stop-loss is checked for the rest of
 *   that bar (we cannot know whether the target was reached after the fill).
 * - Stop-out: if equity falls below settings.stopOutLevel x used margin at a
 *   bar close, all positions are closed at that close.
 * - Overnight financing (swap) is not modelled yet.
 */

export type Side = 1 | -1;
export type OrderType = "market" | "limit" | "stop";

export interface SimSettings {
  startingBalance: number;
  /** Commission as a fraction of notional, charged on entry and on exit. */
  commission: Record<AssetClass, number>;
  /** Spread in pips/points used when the data has no spread. */
  defaultSpreadPips: Record<AssetClass, number>;
  /** Extra adverse slippage on market and stop fills, in pips/points. */
  slippagePips: number;
  /** Close everything when equity < stopOutLevel x used margin. */
  stopOutLevel: number;
}

export const DEFAULT_SIM_SETTINGS: SimSettings = {
  startingBalance: 10_000,
  commission: { forex: 0.00003, metal: 0.00005, index: 0.00005, energy: 0.00005, crypto: 0.0005 },
  defaultSpreadPips: { forex: 1.2, metal: 25, index: 1.5, energy: 3, crypto: 1 },
  slippagePips: 0,
  stopOutLevel: 0.5,
};

export interface Quote {
  time: number;
  mid: number;
  spread: number;
}

export interface Order {
  id: string;
  instrument: string;
  side: Side;
  type: Exclude<OrderType, "market">;
  units: number;
  price: number;
  stop?: number;
  target?: number;
  createdAt: number;
}

export interface Position {
  id: string;
  instrument: string;
  side: Side;
  units: number;
  entryTime: number;
  entryPrice: number;
  stop?: number;
  target?: number;
  /** Price distance to the stop at entry, for R multiples. */
  initialRisk?: number;
  entryCommission: number;
  /** Worst adverse and best favourable move after entry, in price units. */
  mae: number;
  mfe: number;
  fromOrder?: string;
}

export type ExitReason = "manual" | "stop" | "target" | "stop-out";

export interface Trade {
  id: string;
  source: "simulated";
  instrument: string;
  side: Side;
  units: number;
  entryTime: number;
  entryPrice: number;
  exitTime: number;
  exitPrice: number;
  stop?: number;
  target?: number;
  reason: ExitReason;
  grossPnl: number;
  commission: number;
  /** Net of commission, USD. */
  pnl: number;
  r: number | null;
  mae: number;
  mfe: number;
  notes: string;
  tags: string[];
  setup: string;
}

export type SimEventType = "order-placed" | "order-filled" | "order-cancelled" | "position-opened" | "position-modified" | "position-closed" | "stop-out";

export interface SimEvent {
  seq: number;
  time: number;
  type: SimEventType;
  text: string;
}

export interface SimState {
  settings: SimSettings;
  time: number;
  balance: number;
  quotes: Record<string, Quote>;
  orders: Order[];
  positions: Position[];
  trades: Trade[];
  events: SimEvent[];
  nextId: number;
  seq: number;
}

export class SimError extends Error {}

export function createSim(time: number, settings: SimSettings = DEFAULT_SIM_SETTINGS): SimState {
  return { settings, time, balance: settings.startingBalance, quotes: {}, orders: [], positions: [], trades: [], events: [], nextId: 1, seq: 1 };
}

// ---- helpers --------------------------------------------------------------

function inst(id: string): Instrument {
  const i = getInstrument(id);
  if (!i) throw new SimError(`Unknown instrument ${id}`);
  return i;
}

const halfSpread = (s: SimState, i: Instrument, barSpread?: number) => (barSpread ?? s.settings.defaultSpreadPips[i.assetClass] * i.pip) / 2;
const slip = (s: SimState, i: Instrument) => s.settings.slippagePips * i.pip;
const commissionUsd = (s: SimState, i: Instrument, price: number, units: number) => price * units * toUsdRate(i, price) * s.settings.commission[i.assetClass];

function log(s: SimState, type: SimEventType, text: string, time = s.time): SimState {
  return { ...s, events: [...s.events, { seq: s.seq, time, type, text }], seq: s.seq + 1 };
}

const fmtSide = (side: Side) => (side === 1 ? "Buy" : "Sell");

function roundUnits(i: Instrument, units: number) {
  return Math.floor(units / i.unitStep + 1e-9) * i.unitStep;
}

function checkLevels(side: Side, ref: number, stop?: number, target?: number) {
  if (stop !== undefined && !(stop > 0)) throw new SimError("Stop-loss must be a positive price");
  if (target !== undefined && !(target > 0)) throw new SimError("Take-profit must be a positive price");
  if (stop !== undefined && (side === 1 ? stop >= ref : stop <= ref)) throw new SimError(side === 1 ? "Stop-loss must be below the entry for a buy" : "Stop-loss must be above the entry for a sell");
  if (target !== undefined && (side === 1 ? target <= ref : target >= ref)) throw new SimError(side === 1 ? "Take-profit must be above the entry for a buy" : "Take-profit must be below the entry for a sell");
}

// ---- account --------------------------------------------------------------

export function positionPnl(s: SimState, p: Position): number {
  const i = inst(p.instrument);
  const q = s.quotes[p.instrument];
  if (!q) return 0;
  const exit = q.mid - p.side * (q.spread / 2);
  return (exit - p.entryPrice) * p.side * p.units * toUsdRate(i, q.mid);
}

export function unrealized(s: SimState): number {
  return s.positions.reduce((a, p) => a + positionPnl(s, p), 0);
}

export function equity(s: SimState): number {
  return s.balance + unrealized(s);
}

export function marginFor(i: Instrument, price: number, units: number): number {
  return (price * units * toUsdRate(i, price)) / i.leverage;
}

export function usedMargin(s: SimState): number {
  return s.positions.reduce((a, p) => {
    const i = inst(p.instrument);
    const px = s.quotes[p.instrument]?.mid ?? p.entryPrice;
    return a + marginFor(i, px, p.units);
  }, 0);
}

export function freeMargin(s: SimState): number {
  return equity(s) - usedMargin(s);
}

/**
 * Units that lose about `riskPct` of equity if the stop is hit, including
 * commission on both sides. Rounded down to the instrument's size step.
 */
export function unitsForRisk(s: SimState, instrumentId: string, entry: number, stop: number, riskPct: number): number {
  const i = inst(instrumentId);
  const rate = toUsdRate(i, entry);
  const perUnit = Math.abs(entry - stop) * rate + (entry + stop) * rate * s.settings.commission[i.assetClass];
  if (!(perUnit > 0) || !(riskPct > 0)) return 0;
  return roundUnits(i, (equity(s) * riskPct) / 100 / perUnit);
}

// ---- actions ----------------------------------------------------------------

export interface OrderRequest {
  instrument: string;
  side: Side;
  type: OrderType;
  units: number;
  /** Required for limit and stop orders. */
  price?: number;
  stop?: number;
  target?: number;
}

/** Bid/ask a market order on this side would get right now. */
export function marketFill(s: SimState, instrumentId: string, side: Side): number {
  const i = inst(instrumentId);
  const q = s.quotes[instrumentId];
  if (!q) throw new SimError("No price yet for this market");
  return q.mid + side * (q.spread / 2 + slip(s, i));
}

function openPosition(s: SimState, i: Instrument, side: Side, units: number, price: number, time: number, stop?: number, target?: number, fromOrder?: string): SimState {
  const commission = commissionUsd(s, i, price, units);
  const id = `P${s.nextId}`;
  const p: Position = {
    id,
    instrument: i.id,
    side,
    units,
    entryTime: time,
    entryPrice: price,
    stop,
    target,
    initialRisk: stop !== undefined ? Math.abs(price - stop) : undefined,
    entryCommission: commission,
    mae: 0,
    mfe: 0,
    fromOrder,
  };
  const next = { ...s, balance: s.balance - commission, positions: [...s.positions, p], nextId: s.nextId + 1 };
  return log(next, "position-opened", `${id} ${fmtSide(side)} ${units} ${i.id} @ ${price.toFixed(i.digits)}`, time);
}

export function submitOrder(s: SimState, req: OrderRequest): SimState {
  const i = inst(req.instrument);
  if (req.side !== 1 && req.side !== -1) throw new SimError("Invalid side");
  const units = roundUnits(i, req.units);
  if (!(units > 0) || !Number.isFinite(units)) throw new SimError(`Size must be at least ${i.unitStep} units`);
  const q = s.quotes[i.id];
  if (!q) throw new SimError("No price yet for this market");

  if (req.type === "market") {
    const price = marketFill(s, i.id, req.side);
    checkLevels(req.side, price, req.stop, req.target);
    if (marginFor(i, price, units) > freeMargin(s)) throw new SimError("Not enough free margin");
    return openPosition(s, i, req.side, units, price, s.time, req.stop, req.target);
  }

  const price = req.price;
  if (!(price !== undefined && price > 0)) throw new SimError("Enter an order price");
  const ask = q.mid + q.spread / 2;
  const bid = q.mid - q.spread / 2;
  if (req.type === "limit" && (req.side === 1 ? price >= ask : price <= bid)) throw new SimError(req.side === 1 ? "A buy limit must be below the current ask" : "A sell limit must be above the current bid");
  if (req.type === "stop" && (req.side === 1 ? price <= ask : price >= bid)) throw new SimError(req.side === 1 ? "A buy stop must be above the current ask" : "A sell stop must be below the current bid");
  checkLevels(req.side, price, req.stop, req.target);
  const order: Order = { id: `O${s.nextId}`, instrument: i.id, side: req.side, type: req.type, units, price, stop: req.stop, target: req.target, createdAt: s.time };
  const next = { ...s, orders: [...s.orders, order], nextId: s.nextId + 1 };
  return log(next, "order-placed", `${order.id} ${fmtSide(req.side)} ${req.type} ${units} ${i.id} @ ${price.toFixed(i.digits)}`);
}

export function cancelOrder(s: SimState, id: string): SimState {
  const o = s.orders.find((x) => x.id === id);
  if (!o) throw new SimError("Order not found");
  return log({ ...s, orders: s.orders.filter((x) => x.id !== id) }, "order-cancelled", `${id} cancelled`);
}

export function modifyPosition(s: SimState, id: string, levels: { stop?: number | null; target?: number | null }): SimState {
  const p = s.positions.find((x) => x.id === id);
  if (!p) throw new SimError("Position not found");
  const q = s.quotes[p.instrument];
  const next = { ...p };
  if (levels.stop !== undefined) next.stop = levels.stop ?? undefined;
  if (levels.target !== undefined) next.target = levels.target ?? undefined;
  checkLevels(p.side, q ? q.mid : p.entryPrice, next.stop, next.target);
  return log({ ...s, positions: s.positions.map((x) => (x.id === id ? next : x)) }, "position-modified", `${id} stop ${next.stop ?? "none"}, target ${next.target ?? "none"}`);
}

function closeAt(s: SimState, p: Position, price: number, time: number, reason: ExitReason): SimState {
  const i = inst(p.instrument);
  const rate = toUsdRate(i, price);
  const gross = (price - p.entryPrice) * p.side * p.units * rate;
  const exitCommission = commissionUsd(s, i, price, p.units);
  const commission = p.entryCommission + exitCommission;
  const pnl = gross - commission;
  const trade: Trade = {
    id: p.id,
    source: "simulated",
    instrument: p.instrument,
    side: p.side,
    units: p.units,
    entryTime: p.entryTime,
    entryPrice: p.entryPrice,
    exitTime: time,
    exitPrice: price,
    stop: p.stop,
    target: p.target,
    reason,
    grossPnl: gross,
    commission,
    pnl,
    r: p.initialRisk ? pnl / (p.initialRisk * p.units * rate) : null,
    mae: p.mae,
    mfe: p.mfe,
    notes: "",
    tags: [],
    setup: "",
  };
  const next = { ...s, balance: s.balance + gross - exitCommission, positions: s.positions.filter((x) => x.id !== p.id), trades: [...s.trades, trade] };
  return log(next, "position-closed", `${p.id} closed (${reason}) @ ${price.toFixed(i.digits)}, P&L ${pnl.toFixed(2)} USD`, time);
}

export function closePosition(s: SimState, id: string): SimState {
  const p = s.positions.find((x) => x.id === id);
  if (!p) throw new SimError("Position not found");
  return closeAt(s, p, marketFill(s, p.instrument, (-p.side) as Side), s.time, "manual");
}

export function annotateTrade(s: SimState, id: string, patch: Partial<Pick<Trade, "notes" | "tags" | "setup">>): SimState {
  return { ...s, trades: s.trades.map((t) => (t.id === id ? { ...t, ...patch } : t)) };
}

// ---- time -------------------------------------------------------------------

/** Sets the quote for a market without processing orders (used when a session starts). */
export function observe(s: SimState, instrumentId: string, bar: Bar, barMs: number): SimState {
  const i = inst(instrumentId);
  return { ...s, quotes: { ...s.quotes, [instrumentId]: { time: bar.time + barMs, mid: bar.close, spread: halfSpread(s, i, bar.spread) * 2 } } };
}

/** Checks a position's stop and target against one bar. Returns the exit, if any. */
function exitInBar(p: Position, bar: Bar, half: number, stopOnly: boolean): { price: number; reason: ExitReason } | null {
  const long = p.side === 1;
  // A long exits by selling at the bid, a short by buying at the ask.
  const lo = bar.low + (long ? -half : half);
  const hi = bar.high + (long ? -half : half);
  const open = bar.open + (long ? -half : half);
  if (p.stop !== undefined && (long ? lo <= p.stop : hi >= p.stop)) {
    const gapped = long ? open <= p.stop : open >= p.stop;
    return { price: gapped ? open : p.stop, reason: "stop" };
  }
  if (!stopOnly && p.target !== undefined && (long ? hi >= p.target : lo <= p.target)) {
    const gapped = long ? open >= p.target : open <= p.target;
    return { price: gapped ? open : p.target, reason: "target" };
  }
  return null;
}

function trackExcursion(p: Position, bar: Bar): Position {
  const adverse = p.side === 1 ? p.entryPrice - bar.low : bar.high - p.entryPrice;
  const favourable = p.side === 1 ? bar.high - p.entryPrice : p.entryPrice - bar.low;
  return { ...p, mae: Math.max(p.mae, adverse), mfe: Math.max(p.mfe, favourable) };
}

/**
 * Processes one newly closed bar of one market: pending orders, stops and
 * targets, excursions, then the stop-out check at the bar close.
 */
export function advance(s0: SimState, instrumentId: string, bar: Bar, barMs: number): SimState {
  const i = inst(instrumentId);
  let s = s0;
  const half = halfSpread(s, i, bar.spread);
  const barEnd = bar.time + barMs;

  // 1. Existing positions: stops and targets (stop first), then excursions.
  for (const p of s.positions.filter((x) => x.instrument === i.id)) {
    const exit = exitInBar(p, bar, half, false);
    if (exit) s = closeAt(s, p, exit.price, barEnd, exit.reason);
    else s = { ...s, positions: s.positions.map((x) => (x.id === p.id ? trackExcursion(x, bar) : x)) };
  }

  // 2. Pending orders on this market.
  for (const o of s.orders.filter((x) => x.instrument === i.id)) {
    const askLo = bar.low + half;
    const askHi = bar.high + half;
    const bidLo = bar.low - half;
    const bidHi = bar.high - half;
    const askOpen = bar.open + half;
    const bidOpen = bar.open - half;
    let fill: number | null = null;
    if (o.type === "limit") {
      if (o.side === 1 && askLo <= o.price) fill = Math.min(o.price, askOpen);
      if (o.side === -1 && bidHi >= o.price) fill = Math.max(o.price, bidOpen);
    } else {
      if (o.side === 1 && askHi >= o.price) fill = Math.max(o.price + slip(s, i), askOpen);
      if (o.side === -1 && bidLo <= o.price) fill = Math.min(o.price - slip(s, i), bidOpen);
    }
    if (fill === null) continue;
    if (marginFor(i, fill, o.units) > freeMargin(s)) {
      s = log({ ...s, orders: s.orders.filter((x) => x.id !== o.id) }, "order-cancelled", `${o.id} cancelled: not enough free margin`, barEnd);
      continue;
    }
    s = log({ ...s, orders: s.orders.filter((x) => x.id !== o.id) }, "order-filled", `${o.id} filled @ ${fill.toFixed(i.digits)}`, bar.time);
    s = openPosition(s, i, o.side, o.units, fill, bar.time, o.stop, o.target, o.id);
    // Conservative: in the fill bar, only the stop can trigger.
    const p = s.positions[s.positions.length - 1];
    const exit = exitInBar(p, bar, half, true);
    if (exit) s = closeAt(s, p, exit.price, barEnd, exit.reason);
  }

  // 3. New quote at the bar close, then stop-out check.
  s = { ...s, time: Math.max(s.time, barEnd), quotes: { ...s.quotes, [i.id]: { time: barEnd, mid: bar.close, spread: half * 2 } } };
  const used = usedMargin(s);
  if (used > 0 && equity(s) < s.settings.stopOutLevel * used) {
    s = log(s, "stop-out", `Stop-out: equity ${equity(s).toFixed(2)} below ${(s.settings.stopOutLevel * 100).toFixed(0)}% of used margin ${used.toFixed(2)}`, barEnd);
    for (const p of [...s.positions]) {
      const q = s.quotes[p.instrument];
      s = closeAt(s, p, q.mid - p.side * (q.spread / 2), barEnd, "stop-out");
    }
  }
  return s;
}

/** Advances several markets; bars are applied in time order so results are deterministic. */
export function advanceAll(s: SimState, items: { instrument: string; bar: Bar; barMs: number }[], until: number): SimState {
  const sorted = [...items].sort((a, b) => a.bar.time - b.bar.time || a.instrument.localeCompare(b.instrument));
  let next = s;
  for (const it of sorted) next = advance(next, it.instrument, it.bar, it.barMs);
  return { ...next, time: Math.max(next.time, until) };
}
