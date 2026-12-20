import express, { type Request, type Response } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { parseSymbolList } from "./symbols.js";
import { ProviderError } from "./providers/types.js";
import type { QuoteService } from "./quoteService.js";

export interface AppOptions {
  service: QuoteService;
  providerName: string;
  maxSymbols: number;
  /** Folder with the built frontend (served in production if it exists). */
  staticDir?: string;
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

export function createApp({ service, providerName, maxSymbols, staticDir }: AppOptions) {
  const app = express();
  app.disable("x-powered-by");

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

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  if (staticDir && existsSync(path.join(staticDir, "index.html"))) {
    app.use(express.static(staticDir));
    app.get("/{*splat}", (_req, res) => res.sendFile(path.join(staticDir, "index.html")));
  }

  return app;
}
