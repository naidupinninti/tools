function int(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`Environment variable ${name} must be an integer >= ${min} (got "${raw}")`);
  }
  return n;
}

export interface Config {
  port: number;
  cacheTtlMs: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  maxSymbols: number;
  provider: string;
}

export function loadConfig(): Config {
  return {
    port: int("PORT", 8787, 1),
    cacheTtlMs: int("CACHE_TTL_MS", 10_000),
    backoffBaseMs: int("BACKOFF_BASE_MS", 2_000, 1),
    backoffMaxMs: int("BACKOFF_MAX_MS", 60_000, 1),
    maxSymbols: int("MAX_SYMBOLS", 50, 1),
    provider: process.env.MARKET_DATA_PROVIDER || "yahoo",
  };
}
