import { barsUntil } from "@/lib/market/service";
import { isTimeframe } from "@/lib/market/types";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/bars?symbol=EURUSD&tf=1h&until=<ms>[&after=<ms>][&limit=500][&base=5m]
 *
 * Returns candles that closed at or before `until` (the replay clock) and,
 * with `base`, the unfinished current candle built from elapsed base candles.
 * Never returns data from after `until`.
 */
export async function GET(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`bars:${ip}`, 40, 1000)) {
    return Response.json({ error: "Too many requests, slow down" }, { status: 429, headers: { "Retry-After": "1" } });
  }

  const q = new URL(request.url).searchParams;
  const symbol = q.get("symbol") ?? "";
  const tf = q.get("tf") ?? "";
  const until = Number(q.get("until"));
  const afterRaw = q.get("after");
  const after = afterRaw === null ? undefined : Number(afterRaw);
  const limit = Number(q.get("limit") ?? 500);
  const base = q.get("base") ?? undefined;

  if (!/^[A-Z0-9]{3,12}$/.test(symbol)) return bad("Invalid symbol");
  if (!isTimeframe(tf)) return bad("Invalid timeframe");
  if (base !== undefined && !isTimeframe(base)) return bad("Invalid base timeframe");
  if (!Number.isFinite(until) || until < Date.UTC(2000, 0, 1)) return bad("Invalid until");
  if (after !== undefined && (!Number.isFinite(after) || after >= until)) return bad("Invalid after");
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000) return bad("limit must be 1-2000");

  try {
    const r = await barsUntil({ symbol, tf, until, after, limit, base: base as never });
    return Response.json({
      symbol: r.instrument.id,
      tf: r.tf,
      until: r.until,
      source: r.source,
      bars: r.bars,
      partial: r.partial,
    });
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "Unknown instrument") return bad(msg);
    return Response.json({ error: `Market data unavailable: ${msg}` }, { status: 502 });
  }
}

const bad = (error: string) => Response.json({ error }, { status: 400 });
