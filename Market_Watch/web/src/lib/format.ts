export function formatPrice(n: number | null | undefined, currency?: string | null): string {
  if (n === null || n === undefined) return "—";
  const digits = Math.abs(n) < 1 ? 4 : 2;
  const s = n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return currency && currency !== "USD" ? `${s} ${currency}` : s;
}

export function formatSigned(n: number | null, suffix = ""): string {
  if (n === null) return "—";
  const abs = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${abs}${suffix}`;
}

export function formatVolume(n: number | null): string {
  if (n === null) return "—";
  return n.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 });
}

export function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString() : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export const MARKET_STATE_LABEL = {
  pre: "Pre-market",
  open: "Open",
  post: "Post-market",
  closed: "Closed",
  unknown: "Unknown",
} as const;
