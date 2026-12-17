/**
 * Journal statistics over closed trades. Works on any trade list, but the UI
 * never mixes simulated and imported trades unless the user asks for it.
 */

export interface StatTrade {
  instrument: string;
  side: 1 | -1;
  entryTime: number;
  exitTime: number;
  pnl: number;
  r: number | null;
  setup?: string;
}

export interface Bucket {
  key: string;
  trades: number;
  wins: number;
  pnl: number;
}

export interface Stats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  avgR: number | null;
  maxDrawdown: number;
  maxDrawdownPct: number;
  longestLosingStreak: number;
  byWeekday: Bucket[];
  byHour: Bucket[];
  bySession: Bucket[];
  byInstrument: Bucket[];
  bySetup: Bucket[];
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Trading session of a UTC time, by entry hour (simplified, no daylight saving):
 * Asia 00:00-07:00, London 07:00-12:00, London/New York overlap 12:00-16:00,
 * New York 16:00-21:00, After hours 21:00-24:00.
 */
export function sessionOf(t: number): string {
  const h = new Date(t).getUTCHours();
  if (h < 7) return "Asia";
  if (h < 12) return "London";
  if (h < 16) return "London/NY overlap";
  if (h < 21) return "New York";
  return "After hours";
}

function bucketize(trades: StatTrade[], keyOf: (t: StatTrade) => string, order?: string[]): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const k of order ?? []) map.set(k, { key: k, trades: 0, wins: 0, pnl: 0 });
  for (const t of trades) {
    const k = keyOf(t);
    const b = map.get(k) ?? { key: k, trades: 0, wins: 0, pnl: 0 };
    b.trades++;
    if (t.pnl > 0) b.wins++;
    b.pnl += t.pnl;
    map.set(k, b);
  }
  return [...map.values()];
}

export function computeStats(input: StatTrade[], startingBalance: number): Stats {
  const trades = [...input].sort((a, b) => a.exitTime - b.exitTime);
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossProfit = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);
  const rs = trades.map((t) => t.r).filter((r): r is number => r !== null);
  let eq = startingBalance;
  let peak = startingBalance;
  let maxDd = 0;
  let maxDdPct = 0;
  let streak = 0;
  let longest = 0;
  for (const t of trades) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - eq) / peak) * 100);
    streak = t.pnl <= 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  const n = trades.length;
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? (wins.length / n) * 100 : 0,
    netPnl: grossProfit - grossLoss,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
    avgWin: wins.length ? grossProfit / wins.length : 0,
    avgLoss: losses.length ? -grossLoss / losses.length : 0,
    expectancy: n ? (grossProfit - grossLoss) / n : 0,
    avgR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
    maxDrawdown: maxDd,
    maxDrawdownPct: maxDdPct,
    longestLosingStreak: longest,
    byWeekday: bucketize(trades, (t) => DAYS[new Date(t.entryTime).getUTCDay()], DAYS.slice(1).concat(DAYS[0])),
    byHour: bucketize(trades, (t) => String(new Date(t.entryTime).getUTCHours()).padStart(2, "0"), Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"))),
    bySession: bucketize(trades, (t) => sessionOf(t.entryTime), ["Asia", "London", "London/NY overlap", "New York", "After hours"]),
    byInstrument: bucketize(trades, (t) => t.instrument).sort((a, b) => b.trades - a.trades),
    bySetup: bucketize(trades, (t) => t.setup || "No setup").sort((a, b) => b.trades - a.trades),
  };
}

// ---- Monte Carlo ----------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MonteCarloResult {
  runs: number;
  seed: number;
  tradesPerRun: number;
  finalEquity: { p5: number; p50: number; p95: number };
  maxDrawdownPct: { p50: number; p95: number };
  /** Share of runs whose equity ever fell below ruinLevel x starting balance. */
  ruinProbability: number;
}

const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];

/**
 * Resamples the trade P&L list with replacement to show the range of outcomes
 * the same edge could have produced in a different order. A statistical
 * simulation, not a forecast. Same inputs and seed give the same result.
 */
export function monteCarlo(pnls: number[], startingBalance: number, runs = 1000, seed = 42, ruinLevel = 0.5): MonteCarloResult | null {
  if (pnls.length < 2 || runs < 1) return null;
  const rand = mulberry32(seed);
  const finals: number[] = [];
  const dds: number[] = [];
  let ruined = 0;
  for (let r = 0; r < runs; r++) {
    let eq = startingBalance;
    let peak = eq;
    let dd = 0;
    let hitRuin = false;
    for (let i = 0; i < pnls.length; i++) {
      eq += pnls[Math.floor(rand() * pnls.length)];
      peak = Math.max(peak, eq);
      if (peak > 0) dd = Math.max(dd, ((peak - eq) / peak) * 100);
      if (eq < startingBalance * ruinLevel) hitRuin = true;
    }
    finals.push(eq);
    dds.push(dd);
    if (hitRuin) ruined++;
  }
  finals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);
  return {
    runs,
    seed,
    tradesPerRun: pnls.length,
    finalEquity: { p5: pct(finals, 5), p50: pct(finals, 50), p95: pct(finals, 95) },
    maxDrawdownPct: { p50: pct(dds, 50), p95: pct(dds, 95) },
    ruinProbability: ruined / runs,
  };
}
