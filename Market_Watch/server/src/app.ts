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
import type { AlertService } from "./alerts/alertService.js";
import type { AlertItem, Level, LevelKind, Side } from "./alerts/types.js";
import type { PushService } from "./push/pushService.js";
import { currentUser, installAuth, installLocalUser, type AuthOptions } from "./auth/routes.js";

export interface AppOptions {
  service: QuoteService;
  providerName: string;
  maxSymbols: number;
  /** Folder with the built frontend (served in production if it exists). */
  staticDir?: string;
  /** When set, each user's watchlist is synced server-side (used by the cloud recorder). */
  watchlistStore?: WatchlistStore;
  /**
   * Google sign-in with admin approval. Without it, there are no accounts:
   * everyone is the one local user `localUserEmail` (local runs).
   */
  auth?: AuthOptions;
  /** The single user's id when `auth` is off. Default "local". */
  localUserEmail?: string;
  /**
   * When set, POST /internal/record records one minute of ticks. Called by
   * Cloud Scheduler; with `auth`, only a valid scheduler token is accepted.
   */
  recorder?: () => Promise<GuardedResult>;
  /** Price history for the chart panel (recorded in BigQuery, else online). */
  history?: HistoryService;
  /** Server-side stop/target alerts (cloud mode). */
  alerts?: AlertService;
  /** Web Push to subscribed devices (needs alerts and VAPID keys). */
  push?: PushService;
}

const MAX_PRICE = 1e9;

function parsePrice(v: unknown): number | null | undefined {
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v < MAX_PRICE ? v : undefined;
}
const isSide = (v: unknown): v is Side => v === "long" || v === "short";
const isKind = (v: unknown): v is LevelKind => v === "stop" || v === "target";

/** Validates one browser alert for POST /api/alerts/import. */
export function parseImportedItem(raw: unknown): Omit<AlertItem, "updatedAt"> | string {
  const r = raw as { symbol?: unknown; side?: unknown; stop?: unknown; target?: unknown } | null;
  const symbol = normalizeSymbol(String(r?.symbol ?? ""));
  if (!isWellFormedSymbol(symbol)) return `Invalid symbol "${symbol}"`;
  if (!isSide(r?.side)) return "side must be long or short";
  const level = (x: unknown): Level | null | string => {
    if (x === null || x === undefined) return null;
    const l = x as { value?: unknown; state?: unknown };
    const value = parsePrice(l.value);
    if (typeof value !== "number") return "level value must be a positive number";
    if (l.state !== "armed" && l.state !== "triggered" && l.state !== "disarmed") return "level state is invalid";
    return { value, state: l.state };
  };
  const stop = level(r?.stop);
  const target = level(r?.target);
  if (typeof stop === "string") return stop;
  if (typeof target === "string") return target;
  return { symbol, side: r!.side as Side, stop, target };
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

export function createApp({
  service,
  providerName,
  maxSymbols,
  staticDir,
  watchlistStore,
  auth,
  localUserEmail = "local",
  recorder,
  history,
  alerts,
  push,
}: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  // Cloud Run terminates TLS: trust its X-Forwarded-Proto so req.secure and
  // req.protocol are right (secure cookie, links in emails).
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true, provider: providerName });
  });

  // Sign-in and the access gate come first: every /api route below needs an allowed user.
  if (auth) installAuth(app, auth);
  else installLocalUser(app, localUserEmail);
  const uid = (res: Response) => currentUser(res).email;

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
      res.json({ enabled: true, items: await watchlistStore.list(uid(res)) });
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
      await watchlistStore.replace(uid(res), parsed);
      // Alerts for removed tickers go too, so the server stops checking them.
      await alerts?.prune(uid(res), parsed.map((e) => e.symbol));
      res.json({ ok: true, count: parsed.length });
    } catch (err) {
      console.error("watchlist write failed", err);
      res.status(503).json({ error: "Could not save the cloud watchlist" });
    }
  });

  // ---- Server-side alerts --------------------------------------------------
  // All handlers share one error path: a store outage is a 503, not a crash.
  const alertRoute =
    (fn: (req: Request, res: Response, svc: AlertService) => Promise<void>) => async (req: Request, res: Response) => {
      res.set("Cache-Control", "no-store");
      if (!alerts) return void res.status(404).json({ error: "Cloud alerts are not enabled" });
      try {
        await fn(req, res, alerts);
      } catch (err) {
        console.error("alerts request failed", err);
        res.status(503).json({ error: "Cloud alerts are unavailable right now" });
      }
    };

  app.get("/api/alerts", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    if (!alerts) return void res.json({ enabled: false, items: [], events: [] });
    try {
      res.json({ enabled: true, ...(await alerts.list(uid(res))) });
    } catch (err) {
      console.error("alerts read failed", err);
      res.status(503).json({ error: "Could not read cloud alerts" });
    }
  });

  app.put(
    "/api/alerts/:symbol",
    alertRoute(async (req, res, svc) => {
      const symbol = normalizeSymbol(String(req.params.symbol));
      const { side, stop, target } = (req.body ?? {}) as { side?: unknown; stop?: unknown; target?: unknown };
      const s = parsePrice(stop);
      const t = parsePrice(target);
      if (!isWellFormedSymbol(symbol)) return void res.status(400).json({ error: "Invalid symbol" });
      if (!isSide(side)) return void res.status(400).json({ error: "side must be long or short" });
      if (s === undefined || t === undefined) return void res.status(400).json({ error: "stop and target must be positive numbers or null" });
      res.json({ item: await svc.setLevels(uid(res), symbol, side, s, t) });
    }),
  );

  app.post(
    "/api/alerts/:symbol/state",
    alertRoute(async (req, res, svc) => {
      const symbol = normalizeSymbol(String(req.params.symbol));
      const { kind, state } = (req.body ?? {}) as { kind?: unknown; state?: unknown };
      if (!isKind(kind) || (state !== "armed" && state !== "disarmed")) {
        return void res.status(400).json({ error: "Body must be { kind: stop|target, state: armed|disarmed }" });
      }
      const item = await svc.setState(uid(res), symbol, kind, state);
      if (!item) return void res.status(404).json({ error: `No ${kind} level set for ${symbol}` });
      res.json({ item });
    }),
  );

  app.post(
    "/api/alerts/import",
    alertRoute(async (req, res, svc) => {
      const raw = (req.body as { items?: unknown } | null)?.items;
      if (!Array.isArray(raw) || raw.length > maxSymbols) return void res.status(400).json({ error: "Body must be { items: [...] }" });
      const items = [];
      for (const r of raw) {
        const parsed = parseImportedItem(r);
        if (typeof parsed === "string") return void res.status(400).json({ error: parsed });
        items.push(parsed);
      }
      res.json(await svc.importItems(uid(res), items));
    }),
  );

  app.post(
    "/api/alerts/fire",
    alertRoute(async (req, res, svc) => {
      const { symbol: rawSymbol, kind, level, price } = (req.body ?? {}) as Record<string, unknown>;
      const symbol = normalizeSymbol(String(rawSymbol ?? ""));
      const lv = parsePrice(level);
      const pr = parsePrice(price);
      if (!isWellFormedSymbol(symbol) || !isKind(kind) || typeof lv !== "number" || typeof pr !== "number") {
        return void res.status(400).json({ error: "Body must be { symbol, kind, level, price }" });
      }
      res.json(await svc.fire(uid(res), symbol, kind, lv, pr, "browser"));
    }),
  );

  app.delete(
    "/api/alerts/events",
    alertRoute(async (_req, res, svc) => {
      await svc.clearEvents(uid(res));
      res.json({ ok: true });
    }),
  );

  // ---- Web Push --------------------------------------------------------------
  app.get("/api/push/key", (_req, res) => {
    res.set("Cache-Control", "no-store").json(push ? { enabled: true, publicKey: push.publicKey } : { enabled: false, publicKey: null });
  });

  const pushRoute =
    (fn: (req: Request, res: Response, svc: PushService) => Promise<void>) => async (req: Request, res: Response) => {
      res.set("Cache-Control", "no-store");
      if (!push) return void res.status(404).json({ error: "Push notifications are not enabled" });
      try {
        await fn(req, res, push);
      } catch (err) {
        console.error("push request failed", err);
        res.status(503).json({ error: "Push notifications are unavailable right now" });
      }
    };

  app.post(
    "/api/push/subscribe",
    pushRoute(async (req, res, svc) => {
      try {
        await svc.subscribe(uid(res), (req.body as { subscription?: unknown } | null)?.subscription, req.get("user-agent") ?? null);
      } catch (err) {
        if (err instanceof Error && /^Subscription /.test(err.message)) return void res.status(400).json({ error: err.message });
        throw err;
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/push/unsubscribe",
    pushRoute(async (req, res, svc) => {
      const endpoint = (req.body as { endpoint?: unknown } | null)?.endpoint;
      if (typeof endpoint !== "string" || !endpoint) return void res.status(400).json({ error: "Body must be { endpoint }" });
      await svc.unsubscribe(uid(res), endpoint);
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/push/status",
    pushRoute(async (req, res, svc) => {
      const endpoint = (req.body as { endpoint?: unknown } | null)?.endpoint;
      if (typeof endpoint !== "string" || !endpoint) return void res.status(400).json({ error: "Body must be { endpoint }" });
      res.json({ subscribed: await svc.isSubscribed(uid(res), endpoint) });
    }),
  );

  app.post(
    "/api/push/test",
    pushRoute(async (req, res, svc) => {
      const endpoint = (req.body as { endpoint?: unknown } | null)?.endpoint;
      if (typeof endpoint !== "string" || !endpoint) return void res.status(400).json({ error: "Body must be { endpoint }" });
      if (!(await svc.isSubscribed(uid(res), endpoint))) return void res.status(404).json({ error: "This device isn't subscribed" });
      const summary = await svc.send(
        { title: "Market Watch", body: "Test notification: alerts will arrive like this.", tag: "test", url: "/" },
        { userId: uid(res), endpoint },
      );
      res.json(summary);
    }),
  );

  if (recorder) {
    app.post("/internal/record", async (req, res) => {
      // The URL is public when sign-in is on, so the app checks the scheduler's token itself.
      if (auth && !(await auth.verifyScheduler(req.get("authorization")))) {
        return void res.status(403).json({ status: "error", error: "Forbidden" });
      }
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
