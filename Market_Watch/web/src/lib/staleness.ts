/**
 * Converts the server's "data as of" into the client's clock (so server/client
 * clock skew doesn't matter) and decides whether the data is stale.
 */
export function freshAtClientTime(asOf: string, serverTime: string, clientNow: number): number {
  const age = Math.max(0, Date.parse(serverTime) - Date.parse(asOf));
  return clientNow - age;
}

/** Stale when the last good upstream data is older than 2× the refresh interval. */
export function isStale(lastFreshAt: number | null, now: number, refreshMs: number): boolean {
  return lastFreshAt === null || now - lastFreshAt > 2 * refreshMs;
}
