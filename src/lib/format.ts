export const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedUsd = (n: number) => `${n > 0 ? "+" : ""}${usd(n)}`;
export const utc = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
export const toDateInput = (ms: number) => new Date(ms).toISOString().slice(0, 16);
export const fromDateInput = (v: string) => Date.parse(`${v}:00Z`);
export const pnlClass = (n: number) => (n > 0 ? "text-buy" : n < 0 ? "text-sell" : "text-muted");
