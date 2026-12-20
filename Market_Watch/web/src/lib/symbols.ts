/** Same syntax rules as server/src/symbols.ts; the server re-checks everything. */
export const SYMBOL_PATTERN = /^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/;

export function parseSymbolList(input: string): string[] {
  const out: string[] = [];
  for (const part of input.split(/[\s,;]+/)) {
    const s = part.trim().toUpperCase();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Splits user input into symbols to check vs. ones already in the watchlist. */
export function partitionNewSymbols(input: string, existing: string[]) {
  const all = parseSymbolList(input);
  return {
    toCheck: all.filter((s) => !existing.includes(s)),
    duplicates: all.filter((s) => existing.includes(s)),
  };
}
