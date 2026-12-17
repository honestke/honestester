import Link from "next/link";
import { ASSET_CLASSES, INSTRUMENTS } from "@/lib/market/instruments";

const STEPS = [
  { title: "Pick a market and a date", body: "Forex, gold, indices, oil or crypto. Go back to any day you want to practise." },
  { title: "Trade it candle by candle", body: "Press play or step one candle at a time. You only ever see what had happened by then." },
  { title: "Review honestly", body: "Every trade lands in your journal with notes, R multiples and the statistics that matter." },
];

export default function Home() {
  return (
    <div className="overflow-y-auto">
      <section className="mx-auto max-w-5xl px-5 pb-12 pt-16 sm:pt-24">
        <p className="mb-3 text-xs font-medium uppercase tracking-[0.2em] text-brand">Market replay · practice · journal</p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Practise on the past. Find out if your strategy really works.</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">
          Honestester replays historical markets candle by candle so you can practise entries, exits and risk without risking money, then shows you the honest numbers.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/replay" className="rounded-md bg-brand px-5 py-3 font-medium text-bg hover:opacity-90">Start replaying</Link>
          <Link href="/journal" className="rounded-md border border-line px-5 py-3 hover:border-text/40">Open journal</Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 px-5 pb-12 sm:grid-cols-3">
        {STEPS.map((s, i) => (
          <div key={s.title} className="rounded-xl border border-line bg-panel p-5">
            <div className="num text-sm text-brand">0{i + 1}</div>
            <div className="mt-2 font-medium">{s.title}</div>
            <p className="mt-1 text-sm text-muted">{s.body}</p>
          </div>
        ))}
      </section>

      <section className="mx-auto max-w-5xl px-5 pb-16">
        <h2 className="text-sm font-medium uppercase tracking-wide text-muted">{INSTRUMENTS.length} markets</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-5">
          {ASSET_CLASSES.map((c) => (
            <div key={c.id} className="rounded-lg border border-line p-3">
              <div className="text-sm font-medium">{c.label}</div>
              <div className="mt-1 text-xs leading-relaxed text-muted">{INSTRUMENTS.filter((i) => i.assetClass === c.id).map((i) => i.id).join(" · ")}</div>
            </div>
          ))}
        </div>
        <p className="mt-6 text-xs leading-relaxed text-muted">
          Crypto uses real Binance market data. Forex, metals, indices and energy use real OANDA data once an OANDA key is added, and clearly labelled sample data until then. Replay results are simulated and do not predict future performance. Nothing here is investment advice.
        </p>
      </section>
    </div>
  );
}
