"use client";

import type { SavedDrawing } from "@/app/replay/kchart";
import type { Timeframe } from "./market/types";
import type { SimState } from "./sim/engine";

/**
 * Replay sessions saved in this browser (localStorage). No secrets are stored.
 * A server database is on the roadmap; until then sessions stay on this device.
 */

export interface SavedSession {
  version: 1;
  id: string;
  name: string;
  symbol: string;
  tf: Timeframe;
  step: Timeframe;
  /** Replay start time chosen by the user. */
  startTime: number;
  /** Replay clock when last saved. */
  clock: number;
  sim: SimState;
  drawings: SavedDrawing[];
  indicators: string[];
  sampleData: boolean;
  createdAt: number;
  updatedAt: number;
}

const KEY = "ht.sessions.v1";
const listeners = new Set<() => void>();
let cache: SavedSession[] | null = null;
const EMPTY: SavedSession[] = [];

function read(): SavedSession[] {
  if (typeof window === "undefined") return EMPTY;
  if (cache) return cache;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(raw) ? raw.filter((s) => s && s.version === 1 && s.id && s.sim) : [];
  } catch {
    cache = [];
  }
  return cache;
}

function write(list: SavedSession[]) {
  cache = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: keep the in-memory copy for this visit.
  }
  listeners.forEach((l) => l());
}

export const sessionsSnapshot = () => read();
export const serverSnapshot = () => EMPTY;

export function subscribeSessions(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

export function saveSession(s: SavedSession) {
  const list = read().filter((x) => x.id !== s.id);
  write([s, ...list].sort((a, b) => b.updatedAt - a.updatedAt));
}

export function deleteSession(id: string) {
  write(read().filter((x) => x.id !== id));
}

export function updateSession(id: string, patch: (s: SavedSession) => SavedSession) {
  write(read().map((x) => (x.id === id ? patch(x) : x)));
}

export function newSessionId() {
  return `S${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
