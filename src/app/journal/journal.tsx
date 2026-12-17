"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { computeStats, monteCarlo, type Bucket } from "@/lib/analytics/stats";
import { pnlClass, signedUsd, usd, utc } from "@/lib/format";
import { getInstrument } from "@/lib/market/instruments";
import { deleteSession, serverSnapshot, sessionsSnapshot, subscribeSessions, updateSession } from "@/lib/sessions";
import { annotateTrade, type Trade } from "@/lib/sim/engine";

type Row = Trade & { sessionId: string; sessionName: string; sample: boolean };

function csvCell(v: unknown) {
  const s = String(v ?? "");
  // Quote, and neutralise spreadsheet formulas.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function exportCsv(rows: Row[]) {
  const head = ["session", "trade", "source", "data", "instrument", "side", "units", "entry_time_utc", "entry_price", "exit_time_utc", "exit_price", "stop", "target", "exit_reason", "gross_pnl_usd", "commission_usd", "net_pnl_usd", "r", "setup", "tags", "notes"];
  const lines = rows.map((t) =>
    [t.sessionName, t.id, t.source, t.sample ? "sample" : "real", t.instrument, t.side === 1 ? "buy" : "sell", t.units, new Date(t.entryTime).toISOString(), t.entryPrice, new Date(t.exitTime).toISOString(), t.exitPrice, t.stop ?? "", t.target ?? "", t.reason, t.grossPnl.toFixed(2), t.commission.toFixed(2), t.pnl.toFixed(2), t.r?.toFixed(3) ?? "", t.setup, t.tags.join(" "), t.notes].map(csvCell).join(","),
  );
  const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "honestester-trades.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
      <div className={`num mt-1 text-lg ${tone ?? ""}`}>{value}</div>
    </div>
  );
}

function Breakdown({ title, buckets }: { title: string; buckets: Bucket[] }) {
  const shown = buckets.filter((b) => b.trades > 0);
  const max = Math.max(1, ...shown.map((b) => Math.abs(b.pnl)));
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-2 text-xs font-medium">{title}</div>
      {!shown.length && <p className="text-xs text-muted">No trades.</p>}
      <div className="space-y-1">
        {shown.map((b) => (
          <div key={b.key} className="grid grid-cols-[7rem_1fr_5.5rem] items-center gap-2 text-xs">
            <span className="truncate text-muted">{b.key}</span>
            <div className="h-2 rounded bg-panel-2">
              <div className={`h-2 rounded ${b.pnl >= 0 ? "bg-buy" : "bg-sell"}`} style={{ width: `${(Math.abs(b.pnl) / max) * 100}%` }} />
            </div>
            <span className={`num text-right ${pnlClass(b.pnl)}`}>{signedUsd(b.pnl)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function EquityCurve({ rows, start }: { rows: Row[]; start: number }) {
  const ordered = [...rows].sort((a, b) => a.exitTime - b.exitTime);
  const points = ordered.reduce<number[]>((acc, t) => [...acc, acc[acc.length - 1] + t.pnl], [start]);
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const W = 600;
  const H = 140;
  const y = (v: number) => H - 8 - ((v - min) / Math.max(1e-9, max - min)) * (H - 16);
  const d = points.map((v, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const end = points[points.length - 1];
  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="mb-1 flex justify-between text-xs">
        <span className="font-medium">Equity after each trade</span>
        <span className="num text-muted">{usd(start)} → <span className={pnlClass(end - start)}>{usd(end)}</span></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" preserveAspectRatio="none" role="img" aria-label={`Equity from ${usd(start)} to ${usd(end)} over ${points.length - 1} trades`}>
        <line x1="0" x2={W} y1={y(start)} y2={y(start)} stroke="var(--line)" strokeDasharray="4 4" />
        <path d={d} fill="none" stroke={end >= start ? "var(--buy)" : "var(--sell)"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function Journal() {
  const sessions = useSyncExternalStore(subscribeSessions, sessionsSnapshot, serverSnapshot);
  const [sessionFilter, setSessionFilter] = useState("all");
  const [marketFilter, setMarketFilter] = useState("all");
  const [setupFilter, setSetupFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("");

  const all: Row[] = useMemo(
    () => sessions.flatMap((s) => s.sim.trades.map((t) => ({ ...t, sessionId: s.id, sessionName: s.name, sample: s.sampleData }))),
    [sessions],
  );
  const rows = all
    .filter((t) => sessionFilter === "all" || t.sessionId === sessionFilter)
    .filter((t) => marketFilter === "all" || t.instrument === marketFilter)
    .filter((t) => setupFilter === "all" || (t.setup || "No setup") === setupFilter)
    .filter((t) => !tagFilter || t.tags.includes(tagFilter))
    .sort((a, b) => b.exitTime - a.exitTime);

  const chosen = sessionFilter === "all" ? sessions : sessions.filter((s) => s.id === sessionFilter);
  // Drawdown % and the equity curve use one account of the average starting balance.
  const start = chosen.length ? chosen.reduce((a, s) => a + s.sim.settings.startingBalance, 0) / chosen.length : 10_000;
  const stats = computeStats(rows, start);
  const mc = monteCarlo(rows.map((r) => r.pnl), start, 1000, 42);
  const markets = [...new Set(all.map((t) => t.instrument))].sort();
  const setups = [...new Set(all.map((t) => t.setup || "No setup"))].sort();
  const tags = [...new Set(all.flatMap((t) => t.tags))].sort();
  const usesSample = rows.some((r) => r.sample);

  const annotate = (r: Row, patch: Partial<Pick<Trade, "notes" | "tags" | "setup">>) => updateSession(r.sessionId, (s) => ({ ...s, sim: annotateTrade(s.sim, r.id, patch), updatedAt: Date.now() }));

  if (!sessions.length) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <h1 className="text-2xl font-semibold">Your journal is empty</h1>
        <p className="mt-2 text-muted">Start a replay, take a few practice trades, and every closed trade will appear here with its statistics.</p>
        <Link href="/replay" className="mt-5 inline-block rounded-md bg-brand px-4 py-2 font-medium text-bg">Start a replay</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-4 overflow-y-auto p-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-xl font-semibold">Journal</h1>
          <p className="text-xs text-muted">Simulated replay trades only. Results from past data do not predict future performance.</p>
        </div>
        <label className="flex flex-col text-[11px] text-muted">Session
          <select value={sessionFilter} onChange={(e) => setSessionFilter(e.target.value)} className="text-xs">
            <option value="all">All sessions ({sessions.length})</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-[11px] text-muted">Market
          <select value={marketFilter} onChange={(e) => setMarketFilter(e.target.value)} className="text-xs">
            <option value="all">All</option>
            {markets.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-[11px] text-muted">Setup
          <select value={setupFilter} onChange={(e) => setSetupFilter(e.target.value)} className="text-xs">
            <option value="all">All</option>
            {setups.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        {tags.length > 0 && (
          <label className="flex flex-col text-[11px] text-muted">Tag
            <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className="text-xs">
              <option value="">All</option>
              {tags.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        )}
        <button onClick={() => exportCsv(rows)} disabled={!rows.length} className="rounded-md border border-line px-3 py-1.5 text-xs hover:border-text/40 disabled:opacity-40">Export CSV</button>
      </div>

      {usesSample && <p className="rounded border border-brand/40 bg-brand/10 px-3 py-2 text-xs text-brand">Some of these trades were taken on generated sample data, not real prices. Treat their statistics as practice only.</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
        <Stat label="Net P&L" value={signedUsd(stats.netPnl)} tone={pnlClass(stats.netPnl)} />
        <Stat label="Trades" value={String(stats.trades)} />
        <Stat label="Win rate" value={`${stats.winRate.toFixed(1)}%`} />
        <Stat label="Profit factor" value={stats.profitFactor === null ? "-" : stats.profitFactor.toFixed(2)} />
        <Stat label="Expectancy" value={signedUsd(stats.expectancy)} tone={pnlClass(stats.expectancy)} />
        <Stat label="Average R" value={stats.avgR === null ? "-" : `${stats.avgR.toFixed(2)}R`} />
        <Stat label="Max drawdown" value={`${stats.maxDrawdownPct.toFixed(1)}%`} />
        <Stat label="Losing streak" value={String(stats.longestLosingStreak)} />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <EquityCurve rows={rows} start={start} />
        <div className="rounded-lg border border-line bg-panel p-3 text-xs">
          <div className="mb-2 font-medium">What if the same trades came in a different order?</div>
          {mc ? (
            <>
              <p className="text-muted">{mc.runs.toLocaleString()} reshuffles of your {mc.tradesPerRun} trades (drawn with replacement, seed {mc.seed}). A statistical check, not a forecast.</p>
              <dl className="num mt-3 grid grid-cols-2 gap-y-1">
                <dt className="text-muted">Ending equity, bad case (5%)</dt><dd className="text-right">{usd(mc.finalEquity.p5)}</dd>
                <dt className="text-muted">Ending equity, typical (median)</dt><dd className="text-right">{usd(mc.finalEquity.p50)}</dd>
                <dt className="text-muted">Ending equity, good case (95%)</dt><dd className="text-right">{usd(mc.finalEquity.p95)}</dd>
                <dt className="text-muted">Max drawdown, typical / bad</dt><dd className="text-right">{mc.maxDrawdownPct.p50.toFixed(1)}% / {mc.maxDrawdownPct.p95.toFixed(1)}%</dd>
                <dt className="text-muted">Chance of losing half the account</dt><dd className="text-right">{(mc.ruinProbability * 100).toFixed(1)}%</dd>
              </dl>
            </>
          ) : (
            <p className="text-muted">Needs at least two trades.</p>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Breakdown title="By trading session (entry, UTC)" buckets={stats.bySession} />
        <Breakdown title="By weekday (entry, UTC)" buckets={stats.byWeekday} />
        <Breakdown title="By market" buckets={stats.byInstrument} />
        <Breakdown title="By setup" buckets={stats.bySetup} />
      </div>

      <div className="overflow-x-auto rounded-lg border border-line bg-panel">
        <table className="w-full text-xs">
          <thead className="text-left text-muted">
            <tr>{["Closed (UTC)", "Market", "Side", "Entry", "Exit", "Exit reason", "R", "P&L", "Setup", "Tags", "Notes"].map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const digits = getInstrument(t.instrument)?.digits ?? 5;
              return (
                <tr key={`${t.sessionId}:${t.id}`} className="border-t border-line/60 align-top">
                  <td className="num px-3 py-1.5">{utc(t.exitTime)}</td>
                  <td className="px-3 py-1.5">{t.instrument}{t.sample && <span className="ml-1 text-[10px] text-brand">sample</span>}</td>
                  <td className={`px-3 py-1.5 ${t.side === 1 ? "text-buy" : "text-sell"}`}>{t.side === 1 ? "Buy" : "Sell"}</td>
                  <td className="num px-3 py-1.5">{t.entryPrice.toFixed(digits)}</td>
                  <td className="num px-3 py-1.5">{t.exitPrice.toFixed(digits)}</td>
                  <td className="px-3 py-1.5">{t.reason}</td>
                  <td className="num px-3 py-1.5">{t.r === null ? "-" : `${t.r.toFixed(2)}R`}</td>
                  <td className={`num px-3 py-1.5 ${pnlClass(t.pnl)}`}>{signedUsd(t.pnl)}</td>
                  <td className="px-3 py-1.5"><input defaultValue={t.setup} placeholder="e.g. breakout" aria-label={`Setup for trade ${t.id}`} onBlur={(e) => e.target.value !== t.setup && annotate(t, { setup: e.target.value.trim().slice(0, 40) })} className="w-28 py-0.5 text-xs" /></td>
                  <td className="px-3 py-1.5"><input defaultValue={t.tags.join(" ")} placeholder="space separated" aria-label={`Tags for trade ${t.id}`} onBlur={(e) => annotate(t, { tags: [...new Set(e.target.value.split(/\s+/).filter(Boolean).map((x) => x.slice(0, 24)))].slice(0, 10) })} className="w-32 py-0.5 text-xs" /></td>
                  <td className="px-3 py-1.5"><input defaultValue={t.notes} placeholder="What did you see? What would you repeat?" aria-label={`Notes for trade ${t.id}`} onBlur={(e) => e.target.value !== t.notes && annotate(t, { notes: e.target.value.slice(0, 500) })} className="w-64 py-0.5 text-xs" /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="p-4 text-xs text-muted">No trades match these filters.</p>}
      </div>

      <div className="rounded-lg border border-line bg-panel p-3">
        <div className="mb-2 text-xs font-medium">Sessions</div>
        <ul className="divide-y divide-line/60 text-xs">
          {sessions.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-1.5">
              <span className="flex-1">{s.name}{s.sampleData && <span className="ml-1 text-[10px] text-brand">sample data</span>}</span>
              <span className="num text-muted">at {utc(s.clock)}</span>
              <span className="num text-muted">{s.sim.trades.length} trades</span>
              <span className={`num ${pnlClass(s.sim.balance - s.sim.settings.startingBalance)}`}>{signedUsd(s.sim.balance - s.sim.settings.startingBalance)}</span>
              <button onClick={() => window.confirm(`Delete "${s.name}" and all its trades? This cannot be undone.`) && deleteSession(s.id)} className="text-muted hover:text-sell">Delete</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
