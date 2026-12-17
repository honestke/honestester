"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { fromDateInput, pnlClass, signedUsd, toDateInput, usd, utc } from "@/lib/format";
import { ASSET_CLASSES, getInstrument, toUsdRate } from "@/lib/market/instruments";
import { TF_MS, TIMEFRAMES, type AssetClass, type Bar, type Timeframe } from "@/lib/market/types";
import { deleteSession, newSessionId, saveSession, serverSnapshot, sessionsSnapshot, subscribeSessions, type SavedSession } from "@/lib/sessions";
import {
  DEFAULT_SIM_SETTINGS,
  SimError,
  advanceAll,
  annotateTrade,
  cancelOrder,
  closePosition,
  createSim,
  equity,
  freeMargin,
  marginFor,
  marketFill,
  observe,
  positionPnl,
  submitOrder,
  unitsForRisk,
  unrealized,
  type OrderType,
  type Side,
  type SimState,
} from "@/lib/sim/engine";
import { DRAWING_TOOLS, MAIN_INDICATORS, SUB_INDICATORS, createChartHandle, type ChartHandle } from "./kchart";

interface SourceInfo {
  id: "oanda" | "binance" | "sample";
  label: string;
  sample: boolean;
}
interface MarketInfo {
  id: string;
  name: string;
  assetClass: AssetClass;
  digits: number;
  source: SourceInfo;
}
interface Replay {
  id: string;
  name: string;
  startTime: number;
  clock: number;
  sim: SimState;
  createdAt: number;
}

const SPEEDS = [1, 2, 4, 8];
const CONTEXT = 300;
const MAX_HISTORY = 400;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as T;
}

interface BarsResponse {
  until: number;
  source: SourceInfo;
  bars: Bar[];
  partial: Bar | null;
}
interface StepResponse extends BarsResponse {
  stepBars: Bar[];
}

const now = () => Date.now();
const smallerOrEqual = (tf: Timeframe) => TIMEFRAMES.filter((t) => TF_MS[t] <= TF_MS[tf]);

function MarketPicker({ markets, symbol, search, onSearch, onChoose }: { markets: MarketInfo[]; symbol: string; search: string; onSearch: (v: string) => void; onChoose: (id: string) => void }) {
  return (
    <div className="absolute left-0 top-full z-30 mt-1 max-h-[70vh] w-80 overflow-y-auto rounded-lg border border-line bg-panel p-2 shadow-2xl">
      <input autoFocus value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search markets" aria-label="Search markets" className="mb-2 w-full" />
      {ASSET_CLASSES.map((c) => {
        const list = markets.filter((m) => m.assetClass === c.id);
        if (!list.length) return null;
        return (
          <div key={c.id} className="mb-2">
            <div className="px-2 py-1 text-[11px] uppercase tracking-wide text-muted">{c.label}</div>
            {list.map((m) => (
              <button key={m.id} onClick={() => onChoose(m.id)} className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-panel-2 ${m.id === symbol ? "bg-panel-2" : ""}`}>
                <span className="w-16 font-medium">{m.id}</span>
                <span className="flex-1 truncate text-muted">{m.name}</span>
                <span className={`rounded px-1.5 text-[10px] ${m.source.sample ? "bg-brand/15 text-brand" : "bg-buy/15 text-buy"}`}>{m.source.sample ? "Sample" : m.source.id === "oanda" ? "OANDA" : "Binance"}</span>
              </button>
            ))}
          </div>
        );
      })}
      {!markets.length && <p className="p-2 text-xs text-muted">No markets match.</p>}
    </div>
  );
}

export function Workspace() {
  const elRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ChartHandle | null>(null);
  const lastBarRef = useRef(0);
  const busyRef = useRef(false);
  const historyRef = useRef<{ clock: number; sim: SimState }[]>([]);
  const replayRef = useRef<Replay | null>(null);

  const [markets, setMarkets] = useState<MarketInfo[]>([]);
  const [symbol, setSymbol] = useState("EURUSD");
  const [tf, setTf] = useState<Timeframe>("1h");
  const [step, setStep] = useState<Timeframe>("15m");
  const [source, setSource] = useState<SourceInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastPrice, setLastPrice] = useState<number | null>(null);

  const [replay, setReplay] = useState<Replay | null>(null);
  const [historyLen, setHistoryLen] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [setupOpen, setSetupOpen] = useState(false);
  const [startInput, setStartInput] = useState("");
  const [balanceInput, setBalanceInput] = useState(String(DEFAULT_SIM_SETTINGS.startingBalance));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [menu, setMenu] = useState<null | "indicators" | "sessions">(null);
  const [indicators, setIndicators] = useState<string[]>(["VOL"]);
  const [magnet, setMagnet] = useState(true);
  const [tab, setTab] = useState<"positions" | "orders" | "history" | "log">("positions");
  const [ticketOpen, setTicketOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [side, setSide] = useState<Side>(1);
  const [orderType, setOrderType] = useState<OrderType>("market");
  const [orderPrice, setOrderPrice] = useState("");
  const [sizeMode, setSizeMode] = useState<"risk" | "size">("risk");
  const [sizeInput, setSizeInput] = useState("0.1");
  const [riskPct, setRiskPct] = useState("1");
  const [stopInput, setStopInput] = useState("");
  const [targetInput, setTargetInput] = useState("");
  const [ticketMsg, setTicketMsg] = useState<string | null>(null);

  const saved = useSyncExternalStore(subscribeSessions, sessionsSnapshot, serverSnapshot);
  const inst = getInstrument(symbol)!;
  const isForex = inst.assetClass === "forex";

  // ---- data -------------------------------------------------------------------

  const loadChart = useCallback(async (sym: string, chartTf: Timeframe, base: Timeframe, until: number) => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ symbol: sym, tf: chartTf, until: String(until), limit: String(CONTEXT) });
      if (TF_MS[base] < TF_MS[chartTf]) q.set("base", base);
      const r = await getJson<BarsResponse>(`/api/bars?${q}`);
      const i = getInstrument(sym)!;
      handleRef.current?.setData(sym, chartTf, i.digits, r.bars, r.partial);
      lastBarRef.current = r.bars[r.bars.length - 1]?.time ?? until - TF_MS[chartTf] * 2;
      setSource(r.source);
      setLastPrice((r.partial ?? r.bars[r.bars.length - 1])?.close ?? null);
      return r;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const el = elRef.current;
    if (!el) return;
    createChartHandle(el).then((h) => {
      if (cancelled) return h.dispose();
      handleRef.current = h;
      h.toggleIndicator("VOL", false, true);
      loadChart("EURUSD", "1h", "15m", Date.now());
    });
    getJson<{ instruments: MarketInfo[] }>("/api/instruments").then((r) => !cancelled && setMarkets(r.instruments), () => {});
    return () => {
      cancelled = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [loadChart]);

  // Keep the ref, the chart's trade marks and the saved copy in step with the replay.
  useEffect(() => {
    replayRef.current = replay;
    const h = handleRef.current;
    if (!h) return;
    if (!replay) {
      h.drawTrading([], [], []);
      return;
    }
    h.drawTrading(replay.sim.positions, replay.sim.orders, replay.sim.trades);
  }, [replay]);

  const persist = useCallback(
    (r: Replay | null = replayRef.current) => {
      if (!r) return;
      saveSession({
        version: 1,
        id: r.id,
        name: r.name,
        symbol,
        tf,
        step,
        startTime: r.startTime,
        clock: r.clock,
        sim: r.sim,
        drawings: handleRef.current?.getDrawings() ?? [],
        indicators,
        sampleData: !!source?.sample,
        createdAt: r.createdAt,
        updatedAt: Date.now(),
      });
    },
    [symbol, tf, step, indicators, source],
  );

  useEffect(() => {
    const onHide = () => persist();
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, [persist]);

  // ---- replay -------------------------------------------------------------------

  const stepOnce = useCallback(
    async (count = 1) => {
      const r = replayRef.current;
      if (!r || busyRef.current) return;
      busyRef.current = true;
      try {
        const q = new URLSearchParams({ symbol, tf, base: step, from: String(r.clock), after: String(lastBarRef.current), count: String(count) });
        const res = await getJson<StepResponse>(`/api/step?${q}`);
        if (!res.stepBars.length) {
          setPlaying(false);
          setNotice("No more data after this point.");
          return;
        }
        historyRef.current = [...historyRef.current.slice(-(MAX_HISTORY - 1)), { clock: r.clock, sim: r.sim }];
        setHistoryLen(historyRef.current.length);
        const barMs = TF_MS[step];
        const sim = advanceAll(r.sim, res.stepBars.map((bar) => ({ instrument: symbol, bar, barMs })), res.until);
        handleRef.current?.update(res.bars, res.partial);
        if (res.bars.length) lastBarRef.current = res.bars[res.bars.length - 1].time;
        setLastPrice(res.stepBars[res.stepBars.length - 1].close);
        const next = { ...r, clock: res.until, sim };
        replayRef.current = next;
        setReplay(next);
        if (sim.trades.length !== r.sim.trades.length || sim.positions.length !== r.sim.positions.length) persist(next);
      } catch (e) {
        setPlaying(false);
        setError((e as Error).message);
      } finally {
        busyRef.current = false;
      }
    },
    [symbol, tf, step, persist],
  );

  const stepBack = useCallback(async () => {
    const prev = historyRef.current[historyRef.current.length - 1];
    const r = replayRef.current;
    if (!prev || !r || busyRef.current) return;
    busyRef.current = true;
    setPlaying(false);
    historyRef.current = historyRef.current.slice(0, -1);
    setHistoryLen(historyRef.current.length);
    const next = { ...r, clock: prev.clock, sim: prev.sim };
    replayRef.current = next;
    setReplay(next);
    await loadChart(symbol, tf, step, prev.clock);
    busyRef.current = false;
  }, [symbol, tf, step, loadChart]);

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => stepOnce(1), 1000 / speed);
    return () => window.clearInterval(t);
  }, [playing, speed, stepOnce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (!replayRef.current || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        stepOnce(1);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        stepBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [stepOnce, stepBack]);

  const openSetup = () => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 60);
    setStartInput(toDateInput(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 7)));
    setSetupOpen(true);
  };

  const startReplay = async () => {
    const start = fromDateInput(startInput);
    const bal = Number(balanceInput);
    if (!Number.isFinite(start)) return setError("Pick a start date");
    if (!(bal >= 100 && bal <= 100_000_000)) return setError("Starting balance must be between 100 and 100,000,000");
    if (start > Date.now() - 2 * TF_MS[tf]) return setError("Pick a start date in the past");
    setPlaying(false);
    const r = await loadChart(symbol, tf, step, start);
    if (!r) return;
    const last = r.partial ?? r.bars[r.bars.length - 1];
    if (!last) return setError("No data before this date. Pick a later date.");
    let sim = createSim(start, { ...DEFAULT_SIM_SETTINGS, startingBalance: bal });
    sim = observe(sim, symbol, { ...last, time: start - TF_MS[step] }, TF_MS[step]);
    const now = Date.now();
    const next: Replay = { id: newSessionId(), name: `${symbol} ${tf} from ${utc(start).slice(0, 10)}`, startTime: start, clock: start, sim, createdAt: now };
    historyRef.current = [];
    setHistoryLen(0);
    replayRef.current = next;
    setReplay(next);
    setSetupOpen(false);
    setNotice(null);
    persist(next);
  };

  const endReplay = () => {
    persist();
    setPlaying(false);
    setReplay(null);
    replayRef.current = null;
    historyRef.current = [];
    setHistoryLen(0);
    handleRef.current?.clearDrawings();
    loadChart(symbol, tf, step, Date.now());
  };

  const resume = async (s: SavedSession) => {
    setMenu(null);
    setPlaying(false);
    if (replayRef.current) persist();
    setSymbol(s.symbol);
    setTf(s.tf);
    setStep(s.step);
    for (const n of indicators) handleRef.current?.toggleIndicator(n, (MAIN_INDICATORS as readonly string[]).includes(n), false);
    for (const n of s.indicators) handleRef.current?.toggleIndicator(n, (MAIN_INDICATORS as readonly string[]).includes(n), true);
    setIndicators(s.indicators);
    const r = await loadChart(s.symbol, s.tf, s.step, s.clock);
    if (!r) return;
    handleRef.current?.setDrawings(s.drawings);
    const next: Replay = { id: s.id, name: s.name, startTime: s.startTime, clock: s.clock, sim: s.sim, createdAt: s.createdAt };
    historyRef.current = [];
    setHistoryLen(0);
    replayRef.current = next;
    setReplay(next);
  };

  // ---- market and timeframe ----------------------------------------------------

  const chooseMarket = useCallback((id: string) => {
    setPickerOpen(false);
    setSearch("");
    if (id === symbol) return;
    if (replay && !window.confirm("Changing market ends this replay. It is saved and you can resume it from Sessions. Continue?")) return;
    if (replay) {
      persist();
      setReplay(null);
      replayRef.current = null;
      historyRef.current = [];
      setHistoryLen(0);
      handleRef.current?.clearDrawings();
    }
    setPlaying(false);
    setSymbol(id);
    setStopInput("");
    setTargetInput("");
    setOrderPrice("");
    setSizeInput(getInstrument(id)!.assetClass === "forex" ? "0.1" : "1");
    loadChart(id, tf, step, now());
  }, [symbol, replay, persist, tf, step, loadChart]);

  const chooseTf = (next: Timeframe) => {
    if (next === tf) return;
    const nextStep = TF_MS[step] > TF_MS[next] ? next : step;
    setTf(next);
    setStep(nextStep);
    // During a replay the clock stays where it is; only the candle size changes.
    loadChart(symbol, next, nextStep, replay ? replay.clock : now());
  };

  const chooseStep = (next: Timeframe) => {
    setStep(next);
    if (replay) loadChart(symbol, tf, next, replay.clock);
  };

  const toggleIndicator = (name: string, main: boolean) => {
    const on = !indicators.includes(name);
    handleRef.current?.toggleIndicator(name, main, on);
    setIndicators((list) => (on ? [...list, name] : list.filter((n) => n !== name)));
  };

  // ---- trading ------------------------------------------------------------------

  const sim = replay?.sim ?? null;
  const entryEstimate = useMemo(() => {
    if (!sim || !sim.quotes[symbol]) return null;
    if (orderType !== "market") return Number(orderPrice) || null;
    return marketFill(sim, symbol, side);
  }, [sim, symbol, side, orderType, orderPrice]);

  const stopNum = Number(stopInput) || undefined;
  const targetNum = Number(targetInput) || undefined;
  const unitsPlanned = useMemo(() => {
    if (!sim || !entryEstimate) return 0;
    if (sizeMode === "risk") return stopNum ? unitsForRisk(sim, symbol, entryEstimate, stopNum, Number(riskPct)) : 0;
    const n = Number(sizeInput);
    return n > 0 ? n * (isForex ? inst.lotSize : 1) : 0;
  }, [sim, entryEstimate, sizeMode, stopNum, riskPct, sizeInput, symbol, isForex, inst.lotSize]);

  const riskUsd = entryEstimate && stopNum && unitsPlanned ? Math.abs(entryEstimate - stopNum) * unitsPlanned * toUsdRate(inst, entryEstimate) : null;
  const marginUsd = entryEstimate && unitsPlanned ? marginFor(inst, entryEstimate, unitsPlanned) : null;

  const place = () => {
    if (!replay) return;
    setTicketMsg(null);
    try {
      if (sizeMode === "risk" && !stopNum) throw new SimError("Risk sizing needs a stop-loss");
      const next = submitOrder(replay.sim, {
        instrument: symbol,
        side,
        type: orderType,
        units: unitsPlanned,
        price: orderType === "market" ? undefined : Number(orderPrice),
        stop: stopNum,
        target: targetNum,
      });
      const r = { ...replay, sim: next };
      replayRef.current = r;
      setReplay(r);
      persist(r);
      setTicketMsg(orderType === "market" ? "Order filled." : "Order placed.");
      setTab(orderType === "market" ? "positions" : "orders");
    } catch (e) {
      setTicketMsg(e instanceof SimError ? e.message : "Could not place the order");
    }
  };

  const act = (fn: (s: SimState) => SimState) => {
    if (!replay) return;
    try {
      const r = { ...replay, sim: fn(replay.sim) };
      replayRef.current = r;
      setReplay(r);
      persist(r);
    } catch (e) {
      setTicketMsg((e as Error).message);
    }
  };

  const setRR = (k: number) => {
    if (!entryEstimate || !stopNum) return setTicketMsg("Set a stop-loss first");
    setTargetInput((entryEstimate + side * k * Math.abs(entryEstimate - stopNum)).toFixed(inst.digits));
  };

  // ---- render -------------------------------------------------------------------

  const filtered = markets.filter((m) => !search || `${m.id} ${m.name}`.toLowerCase().includes(search.toLowerCase()));
  const current = markets.find((m) => m.id === symbol);

  const renderTicket = () => (
    <div className="flex flex-col gap-3 p-3 text-sm">
      <div className="grid grid-cols-2 gap-1">
        <button onClick={() => setSide(1)} className={`rounded py-2 font-medium ${side === 1 ? "bg-buy text-white" : "bg-panel-2 text-muted"}`}>Buy</button>
        <button onClick={() => setSide(-1)} className={`rounded py-2 font-medium ${side === -1 ? "bg-sell text-white" : "bg-panel-2 text-muted"}`}>Sell</button>
      </div>
      <div className="grid grid-cols-3 gap-1 text-xs">
        {(["market", "limit", "stop"] as const).map((t) => (
          <button key={t} onClick={() => setOrderType(t)} className={`rounded py-1.5 capitalize ${orderType === t ? "bg-panel-2 text-text ring-1 ring-line" : "text-muted"}`}>{t}</button>
        ))}
      </div>
      {orderType !== "market" && (
        <label className="flex flex-col gap-1 text-xs text-muted">
          {orderType === "limit" ? "Limit price" : "Stop price"}
          <input className="num" inputMode="decimal" value={orderPrice} onChange={(e) => setOrderPrice(e.target.value)} placeholder={lastPrice?.toFixed(inst.digits)} />
        </label>
      )}
      <div className="flex gap-1 text-xs">
        <button onClick={() => setSizeMode("risk")} className={`flex-1 rounded py-1 ${sizeMode === "risk" ? "bg-panel-2 text-text" : "text-muted"}`}>Risk %</button>
        <button onClick={() => setSizeMode("size")} className={`flex-1 rounded py-1 ${sizeMode === "size" ? "bg-panel-2 text-text" : "text-muted"}`}>{isForex ? "Lots" : "Units"}</button>
      </div>
      {sizeMode === "risk" ? (
        <label className="flex flex-col gap-1 text-xs text-muted">
          Risk per trade (% of equity)
          <input className="num" inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
        </label>
      ) : (
        <label className="flex flex-col gap-1 text-xs text-muted">
          {isForex ? `Lots (1 lot = ${inst.lotSize.toLocaleString()} units)` : `Units (step ${inst.unitStep})`}
          <input className="num" inputMode="decimal" value={sizeInput} onChange={(e) => setSizeInput(e.target.value)} />
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Stop-loss
          <input className="num" inputMode="decimal" value={stopInput} onChange={(e) => setStopInput(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Take-profit
          <input className="num" inputMode="decimal" value={targetInput} onChange={(e) => setTargetInput(e.target.value)} />
        </label>
      </div>
      <div className="flex gap-1 text-xs">
        {[1, 2, 3].map((k) => (
          <button key={k} onClick={() => setRR(k)} className="flex-1 rounded border border-line py-1 text-muted hover:text-text">1:{k}</button>
        ))}
      </div>
      <dl className="grid grid-cols-2 gap-y-1 text-xs">
        <dt className="text-muted">Size</dt>
        <dd className="num text-right">{unitsPlanned ? `${(isForex ? unitsPlanned / inst.lotSize : unitsPlanned).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${isForex ? "lots" : "units"}` : "-"}</dd>
        <dt className="text-muted">Risk at stop</dt>
        <dd className="num text-right">{riskUsd ? usd(riskUsd) : "-"}</dd>
        <dt className="text-muted">Margin</dt>
        <dd className="num text-right">{marginUsd ? usd(marginUsd) : "-"}</dd>
      </dl>
      <button disabled={!replay} onClick={place} className={`rounded py-2.5 font-medium text-white disabled:opacity-40 ${side === 1 ? "bg-buy" : "bg-sell"}`}>
        {side === 1 ? "Buy" : "Sell"} {orderType === "market" ? "at market" : orderType}
      </button>
      {!replay && <p className="text-xs text-muted">Start a replay to practise trading.</p>}
      {ticketMsg && <p role="status" className="text-xs text-brand">{ticketMsg}</p>}
    </div>
  );

  const renderBottom = () => {
    if (!sim) return <div className="p-4 text-sm text-muted">Start a replay to see positions, orders and trade history here.</div>;
    const rows = (cells: React.ReactNode[][], head: string[]) => (
      <table className="w-full text-xs">
        <thead className="text-left text-muted">
          <tr>{head.map((h) => <th key={h} className="px-3 py-1.5 font-normal">{h}</th>)}</tr>
        </thead>
        <tbody>
          {cells.map((r, i) => (
            <tr key={i} className="border-t border-line/60">{r.map((c, j) => <td key={j} className="num px-3 py-1.5">{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    );
    const sz = (u: number, id: string) => {
      const i = getInstrument(id)!;
      return i.assetClass === "forex" ? `${(u / i.lotSize).toFixed(2)} lots` : u.toLocaleString();
    };
    if (tab === "positions") {
      if (!sim.positions.length) return <div className="p-4 text-sm text-muted">No open positions.</div>;
      return rows(
        sim.positions.map((p) => {
          const pnl = positionPnl(sim, p);
          return [p.id, <span key="s" className={p.side === 1 ? "text-buy" : "text-sell"}>{p.side === 1 ? "Buy" : "Sell"}</span>, p.instrument, sz(p.units, p.instrument), p.entryPrice.toFixed(inst.digits), p.stop?.toFixed(inst.digits) ?? "-", p.target?.toFixed(inst.digits) ?? "-", <span key="p" className={pnlClass(pnl)}>{signedUsd(pnl)}</span>, <button key="c" onClick={() => act((s) => closePosition(s, p.id))} className="rounded border border-line px-2 py-0.5 hover:border-sell hover:text-sell">Close</button>];
        }),
        ["ID", "Side", "Market", "Size", "Entry", "Stop", "Target", "P&L", ""],
      );
    }
    if (tab === "orders") {
      if (!sim.orders.length) return <div className="p-4 text-sm text-muted">No pending orders.</div>;
      return rows(
        sim.orders.map((o) => [o.id, `${o.side === 1 ? "Buy" : "Sell"} ${o.type}`, o.instrument, sz(o.units, o.instrument), o.price.toFixed(inst.digits), o.stop?.toFixed(inst.digits) ?? "-", o.target?.toFixed(inst.digits) ?? "-", utc(o.createdAt), <button key="c" onClick={() => act((s) => cancelOrder(s, o.id))} className="rounded border border-line px-2 py-0.5 hover:text-text">Cancel</button>]),
        ["ID", "Type", "Market", "Size", "Price", "Stop", "Target", "Placed", ""],
      );
    }
    if (tab === "history") {
      if (!sim.trades.length) return <div className="p-4 text-sm text-muted">No closed trades yet.</div>;
      return rows(
        [...sim.trades].reverse().map((t) => [
          t.id,
          <span key="s" className={t.side === 1 ? "text-buy" : "text-sell"}>{t.side === 1 ? "Buy" : "Sell"}</span>,
          utc(t.entryTime),
          utc(t.exitTime),
          t.reason,
          t.r === null ? "-" : `${t.r.toFixed(2)}R`,
          <span key="p" className={pnlClass(t.pnl)}>{signedUsd(t.pnl)}</span>,
          <input key="n" defaultValue={t.notes} placeholder="Add a note" aria-label={`Note for ${t.id}`} onBlur={(e) => e.target.value !== t.notes && act((s) => annotateTrade(s, t.id, { notes: e.target.value.slice(0, 500) }))} className="w-48 py-0.5 text-xs" />,
        ]),
        ["ID", "Side", "Opened", "Closed", "Exit", "R", "P&L", "Notes"],
      );
    }
    return (
      <ol className="num space-y-0.5 p-3 text-xs text-muted">
        {[...sim.events].reverse().slice(0, 200).map((e) => (
          <li key={e.seq}>
            <span className="text-text/60">{utc(e.time)}</span> {e.text}
          </li>
        ))}
      </ol>
    );
  };

  const eq = sim ? equity(sim) : 0;
  const elapsedDays = replay ? (replay.clock - replay.startTime) / 86_400_000 : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* top bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-3 py-2 text-sm">
        <div className="relative">
          <button onClick={() => setPickerOpen((o) => !o)} aria-expanded={pickerOpen} className="flex items-center gap-2 rounded-md bg-panel-2 px-3 py-1.5 font-medium">
            {symbol}
            <span className="text-xs font-normal text-muted">{inst.name}</span>
            <span aria-hidden className="text-muted">▾</span>
          </button>
          {pickerOpen && <MarketPicker markets={filtered} symbol={symbol} search={search} onSearch={setSearch} onChoose={chooseMarket} />}
        </div>
        <div className="flex rounded-md bg-panel-2 p-0.5" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((t) => (
            <button key={t} onClick={() => chooseTf(t)} aria-pressed={t === tf} className={`rounded px-2 py-1 text-xs ${t === tf ? "bg-bg text-text" : "text-muted hover:text-text"}`}>{t}</button>
          ))}
        </div>
        <div className="relative">
          <button onClick={() => setMenu(menu === "indicators" ? null : "indicators")} className="rounded-md px-3 py-1.5 text-muted hover:bg-panel-2 hover:text-text">Indicators</button>
          {menu === "indicators" && (
            <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-lg border border-line bg-panel p-3 shadow-2xl">
              <div className="mb-1 text-[11px] uppercase text-muted">On the price chart</div>
              <div className="mb-3 flex flex-wrap gap-1">
                {MAIN_INDICATORS.map((n) => (
                  <button key={n} onClick={() => toggleIndicator(n, true)} aria-pressed={indicators.includes(n)} className={`rounded px-2 py-1 text-xs ${indicators.includes(n) ? "bg-info/20 text-info" : "bg-panel-2 text-muted"}`}>{n}</button>
                ))}
              </div>
              <div className="mb-1 text-[11px] uppercase text-muted">Below the chart</div>
              <div className="flex flex-wrap gap-1">
                {SUB_INDICATORS.map((n) => (
                  <button key={n} onClick={() => toggleIndicator(n, false)} aria-pressed={indicators.includes(n)} className={`rounded px-2 py-1 text-xs ${indicators.includes(n) ? "bg-info/20 text-info" : "bg-panel-2 text-muted"}`}>{n}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="relative">
          <button onClick={() => setMenu(menu === "sessions" ? null : "sessions")} className="rounded-md px-3 py-1.5 text-muted hover:bg-panel-2 hover:text-text">Sessions{saved.length ? ` (${saved.length})` : ""}</button>
          {menu === "sessions" && (
            <div className="absolute left-0 top-full z-30 mt-1 max-h-96 w-80 overflow-y-auto rounded-lg border border-line bg-panel p-2 shadow-2xl">
              {!saved.length && <p className="p-2 text-xs text-muted">Saved replays appear here.</p>}
              {saved.map((s) => (
                <div key={s.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-panel-2">
                  <button onClick={() => resume(s)} className="flex-1 text-left">
                    <div className="text-sm">{s.name}</div>
                    <div className="text-[11px] text-muted">at {utc(s.clock)} · {s.sim.trades.length} trades{s.sampleData ? " · sample data" : ""}</div>
                  </button>
                  <button onClick={() => window.confirm(`Delete "${s.name}" and its trades?`) && deleteSession(s.id)} aria-label={`Delete ${s.name}`} className="px-1 text-muted hover:text-sell">✕</button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {source && (
            <span title={source.sample ? "Generated prices for practice. Add an OANDA key for real forex, metals, indices and energy data." : `Data: ${source.label}`} className={`rounded px-2 py-1 text-[11px] ${source.sample ? "bg-brand/15 text-brand" : "bg-buy/10 text-buy"}`}>
              {source.sample ? "Sample data, not real prices" : source.label}
            </span>
          )}
          {!replay ? (
            <button onClick={openSetup} className="rounded-md bg-brand px-3 py-1.5 font-medium text-bg">Start replay</button>
          ) : (
            <button onClick={endReplay} className="rounded-md border border-line px-3 py-1.5 text-muted hover:text-text">End replay</button>
          )}
          <button onClick={() => setTicketOpen((o) => !o)} className="rounded-md border border-line px-3 py-1.5 lg:hidden">Order ticket</button>
        </div>
      </div>

      {/* replay bar */}
      {replay && (
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5 text-xs">
          <span className="rounded bg-info/15 px-2 py-0.5 font-medium text-info">REPLAY · simulated</span>
          <span className="num" aria-live="polite">{utc(replay.clock)} UTC</span>
          <div className="flex items-center gap-1">
            <button onClick={stepBack} disabled={!historyLen} title="Step back (←)" aria-label="Step back" className="rounded px-2 py-1 hover:bg-panel disabled:opacity-30">⏮</button>
            <button onClick={() => setPlaying((p) => !p)} title="Play or pause (Space)" aria-label={playing ? "Pause" : "Play"} className="w-14 rounded bg-panel px-2 py-1 font-medium">{playing ? "Pause" : "Play"}</button>
            <button onClick={() => stepOnce(1)} title="Step forward (→)" aria-label="Step forward" className="rounded px-2 py-1 hover:bg-panel">⏭</button>
            <button onClick={() => stepOnce(Math.max(1, Math.round(TF_MS[tf] / TF_MS[step])))} title="Forward one full chart candle" className="rounded px-2 py-1 text-muted hover:bg-panel hover:text-text">+1 candle</button>
          </div>
          <label className="flex items-center gap-1 text-muted">
            Step
            <select value={step} onChange={(e) => chooseStep(e.target.value as Timeframe)} className="py-0.5 text-xs">
              {smallerOrEqual(tf).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <div className="flex items-center gap-1 text-muted">
            Speed
            {SPEEDS.map((s) => (
              <button key={s} onClick={() => setSpeed(s)} aria-pressed={speed === s} className={`rounded px-1.5 py-0.5 ${speed === s ? "bg-panel text-text" : ""}`}>{s}x</button>
            ))}
          </div>
          <span className="num text-muted">{elapsedDays < 1 ? `${Math.round(elapsedDays * 24)}h` : `${elapsedDays.toFixed(1)}d`} into replay</span>
          <span className="flex-1" />
          <span className="hidden text-muted md:inline">Space play · ← → step</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 border-b border-line bg-brand/10 px-3 py-1.5 text-xs text-brand">
          {notice}
          <button onClick={() => setNotice(null)} className="ml-auto" aria-label="Dismiss">✕</button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* drawing tools */}
        <div className="hidden w-10 shrink-0 flex-col items-center gap-0.5 border-r border-line bg-panel py-2 sm:flex">
          {DRAWING_TOOLS.map((t) => (
            <button key={t.name} onClick={() => handleRef.current?.startDrawing(t.name, magnet)} title={t.label} aria-label={t.label} className="h-8 w-8 rounded text-muted hover:bg-panel-2 hover:text-text">{t.icon}</button>
          ))}
          <button onClick={() => setMagnet((m) => !m)} aria-pressed={magnet} title="Snap to candle prices" aria-label="Snap to candle prices" className={`mt-2 h-8 w-8 rounded ${magnet ? "text-brand" : "text-muted"}`}>⦿</button>
          <button onClick={() => window.confirm("Remove all drawings?") && handleRef.current?.clearDrawings()} title="Remove all drawings" aria-label="Remove all drawings" className="h-8 w-8 rounded text-muted hover:text-sell">⌫</button>
        </div>

        {/* chart + bottom panel */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-[320px] flex-1">
            <div ref={elRef} className="absolute inset-0" />
            {loading && <div className="pointer-events-none absolute left-3 top-3 rounded bg-panel/90 px-2 py-1 text-xs text-muted">Loading…</div>}
            {error && (
              <div role="alert" className="absolute left-3 top-3 z-10 flex max-w-md items-start gap-2 rounded border border-sell/40 bg-panel px-3 py-2 text-xs text-sell">
                {error}
                <button onClick={() => setError(null)} aria-label="Dismiss" className="ml-auto">✕</button>
              </div>
            )}
          </div>
          <div className="h-56 shrink-0 border-t border-line bg-panel">
            <div className="flex items-center gap-1 border-b border-line px-2 text-xs">
              {(["positions", "orders", "history", "log"] as const).map((t) => (
                <button key={t} onClick={() => setTab(t)} className={`px-3 py-2 capitalize ${tab === t ? "border-b-2 border-brand text-text" : "text-muted"}`}>
                  {t}
                  {sim && t === "positions" && sim.positions.length ? ` (${sim.positions.length})` : ""}
                  {sim && t === "orders" && sim.orders.length ? ` (${sim.orders.length})` : ""}
                  {sim && t === "history" && sim.trades.length ? ` (${sim.trades.length})` : ""}
                </button>
              ))}
              {sim && (
                <div className="num ml-auto flex gap-4 pr-2 text-[11px]">
                  <span><span className="text-muted">Balance </span>{usd(sim.balance)}</span>
                  <span><span className="text-muted">Equity </span>{usd(eq)}</span>
                  <span className={pnlClass(unrealized(sim))}><span className="text-muted">Open P&L </span>{signedUsd(unrealized(sim))}</span>
                  <span className="hidden md:inline"><span className="text-muted">Free margin </span>{usd(freeMargin(sim))}</span>
                </div>
              )}
            </div>
            <div className="h-[calc(100%-33px)] overflow-auto">{renderBottom()}</div>
          </div>
        </div>

        {/* order ticket */}
        <aside className={`${ticketOpen ? "fixed inset-x-0 bottom-0 z-40 max-h-[80vh] overflow-y-auto border-t" : "hidden"} w-full shrink-0 border-line bg-panel lg:static lg:block lg:w-72 lg:border-l lg:border-t-0`}>
          <div className="flex items-center justify-between border-b border-line px-3 py-2 text-sm">
            <span className="font-medium">Order ticket</span>
            <span className="num text-xs text-muted">{lastPrice?.toFixed(inst.digits) ?? "-"}</span>
            <button onClick={() => setTicketOpen(false)} className="text-muted lg:hidden" aria-label="Close order ticket">✕</button>
          </div>
          {renderTicket()}
          {current?.source.sample && (
            <p className="border-t border-line p-3 text-[11px] leading-relaxed text-muted">This market uses generated sample prices. Set OANDA_API_TOKEN on the server for real forex, metals, indices and energy candles.</p>
          )}
        </aside>
      </div>

      {setupOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="setup-title">
          <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-5">
            <h2 id="setup-title" className="text-lg font-semibold">Start a replay</h2>
            <p className="mt-1 text-sm text-muted">{symbol} · {tf} candles. The chart stops at this moment and nothing after it is shown until you step forward.</p>
            <label className="mt-4 flex flex-col gap-1 text-sm">
              Start (UTC)
              <input type="datetime-local" value={startInput} onChange={(e) => setStartInput(e.target.value)} />
            </label>
            <label className="mt-3 flex flex-col gap-1 text-sm">
              Step size
              <select value={step} onChange={(e) => setStep(e.target.value as Timeframe)}>
                {smallerOrEqual(tf).map((t) => <option key={t} value={t}>{t}{t === tf ? " (one full candle)" : " (candle builds up)"}</option>)}
              </select>
            </label>
            <label className="mt-3 flex flex-col gap-1 text-sm">
              Starting balance (USD)
              <input className="num" inputMode="decimal" value={balanceInput} onChange={(e) => setBalanceInput(e.target.value)} />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setSetupOpen(false)} className="rounded-md px-4 py-2 text-muted">Cancel</button>
              <button onClick={startReplay} className="rounded-md bg-brand px-4 py-2 font-medium text-bg">Start</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
