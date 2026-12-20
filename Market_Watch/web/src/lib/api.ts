import type { QuotesResponse, SymbolValidation } from "./types";

export class ApiError extends Error {}

async function getJson<T>(url: string, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  } catch {
    throw new ApiError("Can't reach the Market Watch server (network offline?)");
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const msg = (body as { error?: string } | null)?.error ?? `Server error ${res.status}`;
    throw new ApiError(msg);
  }
  return body as T;
}

export const fetchQuotes = (symbols: string[], timeoutMs = 10_000) =>
  getJson<QuotesResponse>(`/api/quotes?symbols=${encodeURIComponent(symbols.join(","))}`, timeoutMs);

export const validateSymbols = async (symbols: string[]) =>
  (await getJson<{ results: SymbolValidation[] }>(`/api/validate?symbols=${encodeURIComponent(symbols.join(","))}`, 15_000)).results;
