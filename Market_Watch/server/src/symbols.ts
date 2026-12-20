/**
 * Symbol syntax rules. Covers US tickers (AAPL, BRK-B, BRK.B), exchange
 * suffixes (SHOP.TO, 7203.T), indices (^GSPC), FX/futures (EURUSD=X, ES=F)
 * and crypto pairs (BTC-USD). Existence is checked against the provider.
 */
export const SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/;

export function normalizeSymbol(input: string): string {
  return input.trim().toUpperCase();
}

export function isWellFormedSymbol(symbol: string): boolean {
  return SYMBOL_PATTERN.test(symbol);
}

/** Splits "aapl, msft  tsla" into unique, upper-cased symbols (order kept). */
export function parseSymbolList(input: string): string[] {
  const out: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    const s = normalizeSymbol(part);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}
