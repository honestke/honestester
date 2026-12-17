/**
 * Small in-memory token bucket. Enough for one server process; use a shared
 * store (for example Redis) when running several instances.
 */
const buckets = new Map<string, { tokens: number; at: number }>();

export function rateLimit(key: string, perWindow: number, windowMs: number, now = Date.now()): boolean {
  const b = buckets.get(key) ?? { tokens: perWindow, at: now };
  const refill = ((now - b.at) / windowMs) * perWindow;
  b.tokens = Math.min(perWindow, b.tokens + refill);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value!);
  return true;
}
