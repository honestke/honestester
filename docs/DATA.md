# Market data

## Sources

**Binance (crypto)**

- Public, read-only market-data host `data-api.binance.vision`. No key is needed.
- Candles from 1 minute to 1 week.
- History starts when each pair was listed.

**OANDA v20 (forex, metals, indices, energy)**

- Needs a personal access token in `OANDA_API_TOKEN`. A free practice account is enough.
- Requests are made only on the server.
- Candles are mid prices (`price=MBA`). The bid/ask spread of each candle is kept and used for fills.
- Daily candles open at 00:00 UTC and weekly candles on Monday.
- Candles that have not finished are dropped.

**Sample (fallback)**

- Used for any non-crypto market when no OANDA token is set.
- Prices are a deterministic function of time, seeded per instrument. The same range always gives the same candles, and neighbouring candles join up.
- Forex and CFD sample markets close from Friday 21:00 to Sunday 21:00 UTC.
- The UI labels this data "Sample data, not real prices" on the chart, in saved sessions and in the journal.

**Not used: Dukascopy**

- Its public datafeed refused automated downloads with HTTP 429.
- Getting round that would mean disguising requests as a browser, which we do not do.

**Not available yet: exchange-traded futures**

- CME, ICE and similar exchanges need a licensed data feed.
- The provider boundary (`src/lib/market/providers/*`) is where such a feed would plug in.

## The no-look-ahead rule

All candle data reaches the browser through two endpoints: `/api/bars` and `/api/step`. Both are built on `barsUntil` in `src/lib/market/service.ts`. That function:

1. caps the replay clock at the real current time;
2. returns only candles whose close time (open + timeframe) is at or before the clock;
3. builds the unfinished current candle (`partial`) only from smaller candles that closed by the clock (`partialCandle` in `src/lib/market/candles.ts`).

`/api/step` advances the clock to the close of the next N step candles that exist, skipping weekends and other gaps. It returns only what became visible.

So the browser never holds a future candle it could peek at. Stepping back re-requests the chart at the earlier clock.

Tests in `tests/market.test.ts` cover:

- the cut-off;
- the partial candle;
- stepping across a weekend;
- incremental mode.

## Validation

Every chunk from a provider passes through `validateBars`, which:

- sorts candles by time;
- drops duplicates, candles not aligned to the timeframe and missing or non-positive prices;
- drops candles whose high or low does not contain the open and close;
- reports gaps.

## Caching

- History is fetched in fixed chunks of 500 candles.
- Chunks are kept in memory: closed history for 6 hours, the newest chunk for 30 seconds.
- Identical requests that arrive at the same time share one fetch.
- With several server instances, move this cache to a shared store such as Redis.

## Known limitations

- Candle data (OHLC) does not show the order of prices inside a candle. The fill model (`src/lib/sim/engine.ts`) therefore makes conservative assumptions:
  - if one candle reaches both the stop and the target, the stop fills first;
  - a candle that gaps through a level fills at its open;
  - in the candle where an order fills, only its stop-loss is checked.
- P&L in other currencies (EUR, GBP, JPY, AUD, HKD and so on) is converted to USD:
  - for USD-based forex pairs, with the pair's own price;
  - otherwise, with the approximate fixed rates in `APPROX_USD_RATES`.
- Overnight financing (swap) is not modelled yet.
