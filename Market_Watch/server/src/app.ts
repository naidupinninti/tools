import express, { type Request, type Response } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { isWellFormedSymbol, normalizeSymbol, parseSymbolList } from "./symbols.js";
import { ProviderError } from "./providers/types.js";
import type { QuoteService } from "./quoteService.js";
import type { WatchlistEntry, WatchlistStore } from "./storage/types.js";
import type { GuardedResult } from "./recorder.js";
import type { HistoryService } from "./history/historyService.js";
import { isRange } from "./history/market.js";

export interface AppOptions {
  service: QuoteService;
  providerName: string;
  maxSymbols: number;
  /** Folder with the built frontend (served in production if it exists). */
  staticDir?: string;
  /** When set, the watchlist is synced server-side (used by the cloud recorder). */
  watchlistStore?: WatchlistStore;
  /**
   * When set, POST /internal/record records one minute of ticks. Called by
   * Cloud Scheduler; protected by Cloud Run IAM (only invokers can reach it).
   */
  recorder?: () => Promise<GuardedResult>;
  /** Price history for the chart panel (recorded in BigQuery, else online). */
  history?: HistoryService;
}

/** Validates a PUT /api/watchlist body. Returns an error message or the entries. */
export function parseWatchlistBody(body: unknown, max: number): WatchlistEntry[] | string {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return "Body must be { items: [{ symbol, name }] }";
  if (items.length > max) return `At most ${max} symbols`;
  const out: WatchlistEntry[] = [];
  for (const it of items) {
    const symbol = normalizeSymbol(String((it as { symbol?: unknown })?.symbol ?? ""));
    if (!isWellFormedSymbol(symbol)) return `Invalid symbol "${symbol}"`;
    if (out.some((e) => e.symbol === symbol)) continue;
    const rawName = (it as { name?: unknown }).name;
    out.push({ symbol, name: typeof rawName === "string" ? rawName.slice(0, 200) : null });
  }
  return out;
}

function readSymbols(req: Request, res: Response, max: number): string[] | null {
  const raw = typeof req.query.symbols === "string" ? req.query.symbols : "";
  const symbols = parseSymbolList(raw);
  if (symbols.length === 0) {
    res.status(400).json({ error: "Query parameter 'symbols' is required, e.g. ?symbols=AAPL,MSFT" });
    return null;
  }
  if (symbols.length > max) {
    res.status(400).json({ error: `At most ${max} symbols per request` });
    return null;
  }
  return symbols;
}

export function createApp({ service, providerName, maxSymbols, staticDir, watchlistStore, recorder, history }: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, provider: providerName });
  });

  app.get("/api/quotes", async (req, res) => {
    const symbols = readSymbols(req, res, maxSymbols);
    if (!symbols) return;
    const result = await service.getQuotes(symbols);
    res.set("Cache-Control", "no-store");
    // 503 only when we have nothing at all to show; otherwise return what we
    // have and let the client decide via `asOf`/`upstream` whether it's stale.
    const status = result.unavailable.length === symbols.length && !result.upstream.ok ? 503 : 200;
    res.status(status).json({ provider: providerName, serverTime: new Date().toISOString(), ...result });
  });

  app.get("/api/validate", async (req, res) => {
    const symbols = readSymbols(req, res, maxSymbols);
    if (!symbols) return;
    try {
      const results = await service.validateSymbols(symbols);
      res.set("Cache-Control", "no-store").json({ results });
    } catch (err) {
      const message = err instanceof ProviderError ? err.message : "Validation failed";
      res.status(503).json({ error: `Could not validate symbols right now: ${message}` });
    }
  });

  app.get("/api/history", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!history) return void res.status(404).json({ error: "Price history is not enabled" });
    const symbol = normalizeSymbol(typeof req.query.symbol === "string" ? req.query.symbol : "");
    const range = typeof req.query.range === "string" ? req.query.range.toUpperCase() : "1D";
    if (!isWellFormedSymbol(symbol)) return void res.status(400).json({ error: "Query parameter 'symbol' must be a ticker, e.g. ?symbol=AAPL" });
    if (!isRange(range)) return void res.status(400).json({ error: "Query parameter 'range' must be one of 1D, 5D, 1M, 6M, YTD, 1Y, 5Y, MAX" });
    try {
      res.json(await history.get(symbol, range));
    } catch (err) {
      if (err instanceof ProviderError && err.status === 404) {
        return void res.status(404).json({ error: `No price history found for ${symbol}` });
      }
      const message = err instanceof ProviderError ? err.message : "History lookup failed";
      if (!(err instanceof ProviderError)) console.error("history failed", err);
      res.status(503).json({ error: `Couldn't load price history right now: ${message}` });
    }
  });

  app.get("/api/watchlist", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    if (!watchlistStore) return void res.json({ enabled: false, items: [] });
    try {
      res.json({ enabled: true, items: await watchlistStore.list() });
    } catch (err) {
      console.error("watchlist read failed", err);
      res.status(503).json({ error: "Could not read the cloud watchlist" });
    }
  });

  app.put("/api/watchlist", async (req, res) => {
    if (!watchlistStore) return void res.status(404).json({ error: "Cloud watchlist sync is not enabled" });
    const parsed = parseWatchlistBody(req.body, maxSymbols);
    if (typeof parsed === "string") return void res.status(400).json({ error: parsed });
    try {
      await watchlistStore.replace(parsed);
      res.json({ ok: true, count: parsed.length });
    } catch (err) {
      console.error("watchlist write failed", err);
      res.status(503).json({ error: "Could not save the cloud watchlist" });
    }
  });

  if (recorder) {
    app.post("/internal/record", async (_req, res) => {
      try {
        const result = await recorder();
        console.log(JSON.stringify({ severity: "INFO", message: "record", ...result }));
        res.json(result);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        console.error(JSON.stringify({ severity: "ERROR", message: "record failed", error }));
        // 500 lets Cloud Scheduler log the failure; the next minute runs regardless.
        res.status(500).json({ status: "error", error });
      }
    });
  }

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  if (staticDir && existsSync(path.join(staticDir, "index.html"))) {
    app.use(express.static(staticDir));
    app.get("/{*splat}", (_req, res) => res.sendFile(path.join(staticDir, "index.html")));
  }

  return app;
}
