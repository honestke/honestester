import { stepForward } from "@/lib/market/service";
import { TF_MS, isTimeframe } from "@/lib/market/types";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/step?symbol=EURUSD&tf=1h&base=5m&from=<ms>&after=<ms>[&count=1]
 *
 * Advances the replay clock by `count` base candles and returns only what
 * became visible: new complete chart candles, the unfinished candle, and the
 * base candles that closed during the step (used to fill orders).
 */
export async function GET(request: Request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (!rateLimit(`step:${ip}`, 40, 1000)) {
    return Response.json({ error: "Too many requests, slow down" }, { status: 429, headers: { "Retry-After": "1" } });
  }
  const q = new URL(request.url).searchParams;
  const symbol = q.get("symbol") ?? "";
  const tf = q.get("tf") ?? "";
  const base = q.get("base") ?? "";
  const from = Number(q.get("from"));
  const after = Number(q.get("after"));
  const count = Number(q.get("count") ?? 1);
  const bad = (error: string) => Response.json({ error }, { status: 400 });

  if (!/^[A-Z0-9]{3,12}$/.test(symbol)) return bad("Invalid symbol");
  if (!isTimeframe(tf) || !isTimeframe(base)) return bad("Invalid timeframe");
  if (TF_MS[base] > TF_MS[tf]) return bad("Step must not be larger than the chart timeframe");
  if (!Number.isFinite(from) || from < Date.UTC(2000, 0, 1)) return bad("Invalid from");
  if (!Number.isFinite(after) || after >= from) return bad("Invalid after");
  if (!Number.isInteger(count) || count < 1 || count > 500) return bad("count must be 1-500");

  try {
    const r = await stepForward({ symbol, tf, base, from, after, count });
    return Response.json({ symbol: r.instrument.id, tf: r.tf, until: r.until, source: r.source, bars: r.bars, partial: r.partial, stepBars: r.stepBars });
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "Unknown instrument") return bad(msg);
    return Response.json({ error: `Market data unavailable: ${msg}` }, { status: 502 });
  }
}
