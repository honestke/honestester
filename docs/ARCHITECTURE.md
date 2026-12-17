# Architecture

**App**

- Next.js 16 App Router with React 19 and TypeScript.
- One app serves:
  - the landing page `/`;
  - the replay workspace `/replay`;
  - the journal `/journal`;
  - three JSON endpoints.

**Data path**

```
browser --/api/bars, /api/step--> barsUntil / stepForward (cut-off at the replay clock)
                                     |
                               chunk cache (memory, 500-candle chunks, de-duplicated)
                                     |
                       binance | oanda | sample  ->  validateBars
```

**Practice-trading engine** (`src/lib/sim/engine.ts`)

- Pure functions over a plain `SimState`: create, submit, cancel, modify, close, advance.
- No clock, no randomness and no I/O, so a replay is deterministic and can be saved as JSON.
- Stepping back restores a previous snapshot.
- An event log records every order and fill.

**Sessions**

- Sessions are stored in the browser (`localStorage`). Each one holds:
  - market, timeframe and step;
  - clock;
  - engine state;
  - drawings and indicators.
- No secrets are stored there.
- A server database with accounts is on the roadmap.

**Safety**

- Provider tokens live only in server environment variables.
- API inputs are validated.
- The API is rate-limited per IP; the limiter lives in memory.
- Exported CSV cells are escaped so spreadsheets do not run them as formulas.
