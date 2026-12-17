import type { AssetClass, Instrument } from "./types";

const fx = (id: string, name: string, digits: number, base: number, vol = 0.005): Instrument => ({
  id,
  name,
  assetClass: "forex",
  quote: id.slice(3),
  digits,
  pip: digits === 3 ? 0.01 : 0.0001,
  lotSize: 100_000,
  unitStep: 1000,
  leverage: 30,
  sources: { oanda: `${id.slice(0, 3)}_${id.slice(3)}` },
  sampleBase: base,
  sampleVol: vol,
});

const cfd = (id: string, name: string, assetClass: AssetClass, quote: string, oanda: string, digits: number, base: number, vol: number, pip = 1, unitStep = 0.1): Instrument => ({
  id,
  name,
  assetClass,
  quote,
  digits,
  pip,
  lotSize: 1,
  unitStep,
  leverage: assetClass === "index" ? 20 : assetClass === "metal" ? 20 : 10,
  sources: { oanda },
  sampleBase: base,
  sampleVol: vol,
});

const crypto = (id: string, name: string, digits: number, base: number, vol = 0.03): Instrument => ({
  id,
  name,
  assetClass: "crypto",
  quote: "USD",
  digits,
  pip: Math.pow(10, -digits),
  lotSize: 1,
  unitStep: base >= 1000 ? 0.0001 : base >= 10 ? 0.01 : base >= 0.5 ? 0.1 : 1,
  leverage: 2,
  sources: { binance: id },
  sampleBase: base,
  sampleVol: vol,
});

/** Every market the app knows. Adding a market is one line here. */
export const INSTRUMENTS: Instrument[] = [
  fx("EURUSD", "Euro / US Dollar", 5, 1.08),
  fx("GBPUSD", "British Pound / US Dollar", 5, 1.27),
  fx("USDJPY", "US Dollar / Japanese Yen", 3, 150, 0.006),
  fx("USDCHF", "US Dollar / Swiss Franc", 5, 0.88),
  fx("AUDUSD", "Australian Dollar / US Dollar", 5, 0.66, 0.006),
  fx("NZDUSD", "New Zealand Dollar / US Dollar", 5, 0.6, 0.006),
  fx("USDCAD", "US Dollar / Canadian Dollar", 5, 1.36),
  fx("EURGBP", "Euro / British Pound", 5, 0.85, 0.004),
  fx("EURJPY", "Euro / Japanese Yen", 3, 162, 0.006),
  fx("GBPJPY", "British Pound / Japanese Yen", 3, 190, 0.007),
  fx("AUDJPY", "Australian Dollar / Japanese Yen", 3, 99, 0.007),
  fx("CADJPY", "Canadian Dollar / Japanese Yen", 3, 110, 0.006),
  fx("CHFJPY", "Swiss Franc / Japanese Yen", 3, 170, 0.006),
  fx("EURAUD", "Euro / Australian Dollar", 5, 1.64, 0.006),
  fx("EURCHF", "Euro / Swiss Franc", 5, 0.95, 0.004),
  fx("EURCAD", "Euro / Canadian Dollar", 5, 1.47),
  fx("GBPCHF", "British Pound / Swiss Franc", 5, 1.12),
  fx("GBPAUD", "British Pound / Australian Dollar", 5, 1.93, 0.006),
  fx("AUDCAD", "Australian Dollar / Canadian Dollar", 5, 0.9),
  fx("AUDNZD", "Australian Dollar / New Zealand Dollar", 5, 1.09, 0.004),

  cfd("XAUUSD", "Gold", "metal", "USD", "XAU_USD", 2, 2300, 0.011, 0.01, 1),
  cfd("XAGUSD", "Silver", "metal", "USD", "XAG_USD", 3, 28, 0.018, 0.001, 1),
  cfd("XPTUSD", "Platinum", "metal", "USD", "XPT_USD", 2, 950, 0.016, 0.01, 1),

  cfd("US30", "Dow Jones 30", "index", "USD", "US30_USD", 1, 39000, 0.01),
  cfd("SPX500", "S&P 500", "index", "USD", "SPX500_USD", 1, 5200, 0.01),
  cfd("NAS100", "Nasdaq 100", "index", "USD", "NAS100_USD", 1, 18000, 0.013),
  cfd("US2000", "Russell 2000", "index", "USD", "US2000_USD", 2, 2050, 0.014),
  cfd("GER40", "Germany 40 (DAX)", "index", "EUR", "DE30_EUR", 1, 18000, 0.011),
  cfd("UK100", "UK 100 (FTSE)", "index", "GBP", "UK100_GBP", 1, 8000, 0.009),
  cfd("FRA40", "France 40 (CAC)", "index", "EUR", "FR40_EUR", 1, 7900, 0.011),
  cfd("EU50", "Euro Stoxx 50", "index", "EUR", "EU50_EUR", 1, 4900, 0.011),
  cfd("JPN225", "Japan 225 (Nikkei)", "index", "USD", "JP225_USD", 1, 38000, 0.013),
  cfd("AUS200", "Australia 200", "index", "AUD", "AU200_AUD", 1, 7800, 0.009),
  cfd("HK33", "Hong Kong 33", "index", "HKD", "HK33_HKD", 1, 17500, 0.015),

  cfd("USOIL", "WTI Crude Oil", "energy", "USD", "WTICO_USD", 3, 78, 0.022, 0.01, 1),
  cfd("UKOIL", "Brent Crude Oil", "energy", "USD", "BCO_USD", 3, 82, 0.02, 0.01, 1),
  cfd("NATGAS", "Natural Gas", "energy", "USD", "NATGAS_USD", 3, 2.5, 0.035, 0.001, 1),

  crypto("BTCUSDT", "Bitcoin", 2, 65000),
  crypto("ETHUSDT", "Ethereum", 2, 3200, 0.035),
  crypto("SOLUSDT", "Solana", 3, 150, 0.045),
  crypto("BNBUSDT", "BNB", 2, 580),
  crypto("XRPUSDT", "XRP", 4, 0.55, 0.04),
  crypto("ADAUSDT", "Cardano", 4, 0.45, 0.04),
  crypto("DOGEUSDT", "Dogecoin", 5, 0.15, 0.05),
  crypto("AVAXUSDT", "Avalanche", 3, 35, 0.05),
  crypto("LINKUSDT", "Chainlink", 3, 15, 0.045),
  crypto("LTCUSDT", "Litecoin", 2, 80, 0.04),
  crypto("DOTUSDT", "Polkadot", 3, 7, 0.045),
  crypto("TRXUSDT", "TRON", 5, 0.12, 0.03),
];

export const ASSET_CLASSES: { id: AssetClass; label: string }[] = [
  { id: "forex", label: "Forex" },
  { id: "metal", label: "Metals" },
  { id: "index", label: "Indices" },
  { id: "energy", label: "Energy" },
  { id: "crypto", label: "Crypto" },
];

const BY_ID = new Map(INSTRUMENTS.map((i) => [i.id, i]));

export function getInstrument(id: string): Instrument | undefined {
  return BY_ID.get(id);
}

/**
 * Approximate value of one unit of `currency` in USD, used to convert P&L of
 * markets not quoted in USD. When the market is quoted against USD the live
 * replay price is used instead (see toUsdRate). These fixed rates are a
 * documented simplification, not market data.
 */
export const APPROX_USD_RATES: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  JPY: 1 / 150,
  CHF: 1.13,
  AUD: 0.66,
  NZD: 0.6,
  CAD: 0.73,
  HKD: 0.128,
};

/** USD value of one unit of the instrument's quote currency at `price`. */
export function toUsdRate(inst: Instrument, price: number): number {
  if (inst.quote === "USD") return 1;
  // USDJPY, USDCHF, USDCAD: quote currency per USD is the price itself.
  if (inst.assetClass === "forex" && inst.id.startsWith("USD") && price > 0) return 1 / price;
  return APPROX_USD_RATES[inst.quote] ?? 1;
}
