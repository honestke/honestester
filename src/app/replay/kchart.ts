"use client";

import type { Chart, KLineData, Period } from "klinecharts";
import type { Bar, Timeframe } from "@/lib/market/types";
import type { Order, Position, Trade } from "@/lib/sim/engine";

/**
 * Thin wrapper around KLineChart (Apache-2.0). The library touches `window`
 * at import time, so it is loaded only in the browser.
 */

export const DRAWING_TOOLS = [
  { name: "segment", label: "Trend line", icon: "╱" },
  { name: "rayLine", label: "Ray", icon: "↗" },
  { name: "straightLine", label: "Extended line", icon: "⟋" },
  { name: "horizontalStraightLine", label: "Horizontal line", icon: "━" },
  { name: "horizontalRayLine", label: "Horizontal ray", icon: "⟶" },
  { name: "verticalStraightLine", label: "Vertical line", icon: "┃" },
  { name: "parallelStraightLine", label: "Parallel channel", icon: "⫽" },
  { name: "fibonacciLine", label: "Fibonacci retracement", icon: "𝑓" },
  { name: "htRectangle", label: "Rectangle / zone", icon: "▭" },
  { name: "priceLine", label: "Price label", icon: "$" },
  { name: "simpleAnnotation", label: "Note", icon: "✎" },
  { name: "brush", label: "Brush", icon: "〰" },
] as const;

export const MAIN_INDICATORS = ["MA", "EMA", "SMA", "BOLL", "SAR", "BBI"] as const;
export const SUB_INDICATORS = ["VOL", "MACD", "RSI", "KDJ", "CCI", "DMI", "OBV", "WR", "TRIX", "MTM", "ROC", "AO", "PSY", "BIAS", "EMV", "VR", "CR", "BRAR", "DMA", "PVT", "AVP"] as const;

const PERIODS: Record<Timeframe, Period> = {
  "1m": { type: "minute", span: 1 },
  "5m": { type: "minute", span: 5 },
  "15m": { type: "minute", span: 15 },
  "30m": { type: "minute", span: 30 },
  "1h": { type: "hour", span: 1 },
  "4h": { type: "hour", span: 4 },
  "1d": { type: "day", span: 1 },
  "1w": { type: "week", span: 1 },
};

const toK = (b: Bar): KLineData => ({ timestamp: b.time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume });

/** A user drawing in a form that can be saved and restored. */
export interface SavedDrawing {
  name: string;
  points: { timestamp: number; value: number }[];
  text?: string;
}

const C = { buy: "#26b07a", sell: "#e5534b", info: "#5b9cf5", brand: "#f2b544", grid: "#18212d", axis: "#243041", text: "#93a1b5" };

let registered = false;

export interface ChartHandle {
  setData(symbol: string, tf: Timeframe, digits: number, bars: Bar[], partial: Bar | null): void;
  /** Adds newly closed bars and replaces the unfinished candle. */
  update(bars: Bar[], partial: Bar | null): void;
  drawTrading(positions: Position[], orders: Order[], trades: Trade[]): void;
  startDrawing(tool: string, magnet: boolean): void;
  clearDrawings(): void;
  getDrawings(): SavedDrawing[];
  setDrawings(d: SavedDrawing[]): void;
  toggleIndicator(name: string, main: boolean, on: boolean): void;
  dispose(): void;
}

export async function createChartHandle(el: HTMLElement): Promise<ChartHandle> {
  const k = await import("klinecharts");
  if (!registered) {
    k.registerOverlay({
      name: "htRectangle",
      totalStep: 3,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ coordinates }) => {
        if (coordinates.length < 2) return [];
        const [a, b] = coordinates;
        return [
          {
            type: "polygon",
            attrs: { coordinates: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] },
            styles: { style: "stroke_fill", color: "rgba(242,181,68,0.10)", borderColor: C.brand, borderSize: 1 },
          },
        ];
      },
    });
    registered = true;
  }

  // Each handle gets its own element, so a disposed handle never touches another one (React StrictMode).
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0";
  el.appendChild(host);
  const chart: Chart | null = k.init(host, { styles: "dark", timezone: "Etc/UTC" });
  if (!chart) throw new Error("Chart failed to start");
  chart.setStyles({
    grid: { horizontal: { color: C.grid }, vertical: { color: C.grid } },
    candle: {
      bar: {
        upColor: C.buy, downColor: C.sell, noChangeColor: C.text,
        upBorderColor: C.buy, downBorderColor: C.sell, noChangeBorderColor: C.text,
        upWickColor: C.buy, downWickColor: C.sell, noChangeWickColor: C.text,
      },
    },
    xAxis: { axisLine: { color: C.axis }, tickText: { color: C.text } },
    yAxis: { axisLine: { color: C.axis }, tickText: { color: C.text } },
    separator: { color: C.axis },
  });

  let data: KLineData[] = [];
  let push: ((d: KLineData) => void) | null = null;
  chart.setDataLoader({
    getBars: ({ type, callback }) => callback(type === "init" ? data : [], false),
    subscribeBar: ({ callback }) => {
      push = callback;
    },
    unsubscribeBar: () => {
      push = null;
    },
  });

  const emit = (d: KLineData) => {
    const last = data[data.length - 1];
    if (last && last.timestamp === d.timestamp) data[data.length - 1] = d;
    else if (!last || d.timestamp > last.timestamp) data.push(d);
    else return;
    push?.(d);
  };

  return {
    setData(symbol, tf, digits, bars, partial) {
      data = bars.map(toK);
      if (partial) data.push(toK(partial));
      chart.setSymbol({ ticker: symbol, pricePrecision: digits, volumePrecision: 0 });
      chart.setPeriod(PERIODS[tf]);
      chart.resetData();
    },
    update(bars, partial) {
      for (const b of bars) emit(toK(b));
      if (partial) emit(toK(partial));
    },
    drawTrading(positions, orders, trades) {
      chart.removeOverlay({ groupId: "trading" });
      const line = (value: number, color: string, ts: number, style: "solid" | "dashed") =>
        chart.createOverlay({ name: "horizontalRayLine", groupId: "trading", lock: true, points: [{ timestamp: ts, value }], styles: { line: { color, style, size: 1 } } });
      for (const p of positions) {
        line(p.entryPrice, C.info, p.entryTime, "solid");
        if (p.stop !== undefined) line(p.stop, C.sell, p.entryTime, "dashed");
        if (p.target !== undefined) line(p.target, C.buy, p.entryTime, "dashed");
        chart.createOverlay({ name: "simpleAnnotation", groupId: "trading", lock: true, points: [{ timestamp: p.entryTime, value: p.entryPrice }], extendData: `${p.side === 1 ? "Buy" : "Sell"} ${p.id}` });
      }
      for (const o of orders) {
        line(o.price, C.brand, o.createdAt, "dashed");
        chart.createOverlay({ name: "simpleAnnotation", groupId: "trading", lock: true, points: [{ timestamp: o.createdAt, value: o.price }], extendData: `${o.side === 1 ? "Buy" : "Sell"} ${o.type} ${o.id}` });
      }
      for (const t of trades.slice(-80)) {
        chart.createOverlay({
          name: "segment",
          groupId: "trading",
          lock: true,
          points: [
            { timestamp: t.entryTime, value: t.entryPrice },
            { timestamp: t.exitTime, value: t.exitPrice },
          ],
          styles: { line: { color: t.pnl >= 0 ? C.buy : C.sell, style: "dashed", size: 2 } },
        });
      }
    },
    startDrawing(tool, magnet) {
      let extendData: string | undefined;
      if (tool === "simpleAnnotation") {
        const text = window.prompt("Note text");
        if (!text) return;
        extendData = text.slice(0, 80);
      }
      chart.createOverlay({ name: tool, groupId: "draw", mode: magnet ? "weak_magnet" : "normal", extendData });
    },
    clearDrawings() {
      chart.removeOverlay({ groupId: "draw" });
    },
    getDrawings() {
      return chart
        .getOverlays({ groupId: "draw" })
        .filter((o) => o.currentStep === -1 || o.points.length >= 1)
        .map((o) => ({
          name: o.name,
          points: o.points.map((p) => ({ timestamp: p.timestamp ?? 0, value: p.value ?? 0 })),
          text: typeof o.extendData === "string" ? o.extendData : undefined,
        }))
        .filter((d) => d.points.length && d.points.every((p) => p.timestamp > 0));
    },
    setDrawings(list) {
      chart.removeOverlay({ groupId: "draw" });
      for (const d of list) chart.createOverlay({ name: d.name, groupId: "draw", points: d.points, extendData: d.text });
    },
    toggleIndicator(name, main, on) {
      if (on) chart.createIndicator(main ? { name, paneId: "candle_pane" } : name, main);
      else chart.removeIndicator(main ? { name, paneId: "candle_pane" } : { name });
    },
    dispose() {
      k.dispose(host);
      host.remove();
    },
  };
}
