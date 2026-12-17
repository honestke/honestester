"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/replay", label: "Replay" },
  { href: "/journal", label: "Journal" },
];

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight" aria-label="Honestester home">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <rect x="3" y="6" width="4" height="9" rx="1" fill="var(--buy)" />
        <line x1="5" y1="3" x2="5" y2="18" stroke="var(--buy)" strokeWidth="1.5" />
        <rect x="12" y="4" width="4" height="8" rx="1" fill="var(--brand)" />
        <line x1="14" y1="2" x2="14" y2="15" stroke="var(--brand)" strokeWidth="1.5" />
      </svg>
      <span>
        Honest<span className="text-brand">ester</span>
      </span>
    </Link>
  );
}

export function Header() {
  const path = usePathname();
  return (
    <header className="flex h-12 shrink-0 items-center gap-6 border-b border-line bg-panel px-4">
      <Logo />
      <nav className="flex gap-1 text-sm">
        {LINKS.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            aria-current={path.startsWith(l.href) ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 ${path.startsWith(l.href) ? "bg-panel-2 text-text" : "text-muted hover:text-text"}`}
          >
            {l.label}
          </Link>
        ))}
      </nav>
      <span className="ml-auto hidden text-[11px] text-muted sm:block">Practice only. Simulated trades, no real money.</span>
    </header>
  );
}
