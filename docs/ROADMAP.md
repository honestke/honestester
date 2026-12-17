# Roadmap

Honestester is built in stages. ✅ means done and tested; everything else is not built yet.

## 1. Foundation ✅
- ✅ Instrument model covering forex, metals, indices, energy and crypto.
- ✅ Data sources: Binance, OANDA and labelled sample data.
- ✅ Candle validation and caching.
- ✅ Replay endpoints that never return data after the replay clock.

## 2. Replay ✅ (partly)
- ✅ Step forward and back; play at 1x to 8x; keyboard shortcuts.
- ✅ Step size smaller than the chart candle, with the candle building up.
- ✅ Changing timeframe keeps the replay clock.
- ✅ Saved sessions, including drawings.
- ⏳ Several synced charts side by side.
- ⏳ Jump to a date during a replay.
- ⏳ Several markets in one session.

## 3. Practice trading ✅ (partly)
- ✅ Market, limit and stop orders.
- ✅ Stop-loss, take-profit and risk sizing.
- ✅ Spread, commission, slippage setting, margin and stop-out.
- ✅ Conversion to USD.
- ⏳ Editing stop and target by dragging them on the chart.
- ⏳ Trailing stops, partial closes, OCO orders and swap.

## 4. Journal and analytics ✅ (partly)
- ✅ Statistics: win rate, profit factor, expectancy, R, drawdown and losing streaks.
- ✅ Breakdowns by session, weekday, market and setup.
- ✅ Equity curve, Monte Carlo, notes, tags and setups, CSV export.
- ⏳ CSV import of your own candles.
- ⏳ CSV import of live trades, kept apart from simulated trades unless you ask to combine them.
- ⏳ Screenshots on trades.

## 5. Rules, integrations, scripting
- ⏳ Trading-plan rules with warnings, for example a maximum daily loss.
- ⏳ Read-only broker imports.
- ⏳ User strategies in a sandbox: an isolated worker with no network or file access and time and memory limits. Disabled until that sandbox exists.

## 6. Accounts and operations
- ⏳ User accounts and a server database.
- ⏳ Shared cache (Redis).
- ⏳ Monitoring and deployment guide.

No pricing, subscriptions or billing are planned.
