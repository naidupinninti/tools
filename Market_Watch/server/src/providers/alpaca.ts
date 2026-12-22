/**
 * Alpaca Markets adapter (official REST API, free "Basic" market-data plan).
 * Used as the BACKUP source behind Yahoo (see failover.ts). Everything
 * Alpaca-specific — hosts, field names, error shapes — is isolated here.
 *
 * Endpoints (docs.alpaca.markets; shapes checked with a live paper-account key
 * on 2026-12-22):
 *  - GET {data}/v2/stocks/snapshots?symbols=A,B&feed=iex
 *      -> { AAPL: { latestTrade:{t,p,...}, dailyBar:{t,o,h,l,c,v,...},
 *                   prevDailyBar:{...}, minuteBar, latestQuote }, ... }
 *      Unknown symbols are simply absent; a MALFORMED symbol (e.g. "BRK-B")
 *      fails the whole request with 400 "invalid symbol: X".
 *  - GET {data}/v2/stocks/bars?symbols=A&timeframe=1Day&start&end&feed=sip
 *      -> { bars: { AAPL: [{t,o,h,l,c,v,...}] }, next_page_token }
 *      Daily/weekly/monthly `t` is midnight New York time. Minute bars include
 *      pre/post-market trades.
 *  - GET {trading}/v3/clock?markets=XNYS -> { clocks: [{ phase, is_market_day }] }
 *      phase: overnight | pre | core | post | closed.
 *  - GET {trading}/v2/assets/{symbol} -> { symbol, name, status, class };
 *      404 for unknown symbols.
 *
 * Free-plan limits that shape the design:
 *  - real-time prices come from the IEX exchange only (`feed=iex`), so the
 *    last price can differ slightly from the consolidated price, and IEX
 *    volume is only a sliver of the real volume;
 *  - the full-market feed (`feed=sip`) is allowed only for data at least 15
 *    minutes old (403 "subscription does not permit querying recent SIP
 *    data" otherwise). So previous close, day high/low and volume come from
 *    SIP daily bars ending 16 minutes ago (they match the official closes),
 *    and the last 15 minutes of an intraday chart come from IEX;
 *  - 200 requests/minute; 429 when exceeded.
 * Only US stocks/ETFs are covered: indices (^GSPC), FX, futures, crypto and
 * non-US listings are reported as unavailable, not as unknown.
 */
import { nyDate, nyMinuteOfDay } from "../history/market.js";
import {
  ProviderError,
  type HistoryBar,
  type HistoryRequest,
  type HistoryResult,
  type MarketDataProvider,
  type MarketState,
  type Quote,
  type QuoteBatch,
  type SymbolValidation,
} from "./types.js";

export interface AlpacaOptions {
  keyId: string;
  secretKey: string;
  /** Market-data host. */
  dataUrl?: string;
  /** Trading-API host (clock, assets). Paper keys need the paper host. */
  tradingUrl?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

type Raw = Record<string, unknown>;

const SIP_DELAY_MS = 16 * 60_000; // free plan: SIP data must be >= 15 min old
const CLOCK_TTL_MS = 60_000;
const DAILY_TTL_MS = 2 * 60_000;
const NAME_TTL_MS = 24 * 3600_000;
const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;

/** US stock / ETF tickers, optionally with a share class: AAPL, BRK-B, BRK.B. */
const US_STOCK = /^[A-Z]{1,6}([.-][A-Z])?$/;
export const isAlpacaSymbol = (s: string) => US_STOCK.test(s);
/** Yahoo writes share classes with "-" (BRK-B); Alpaca with "." (BRK.B). */
export const toAlpacaSymbol = (s: string) => s.replace("-", ".");

/** "Apple Inc. Common Stock" -> "Apple Inc." (Alpaca appends the share type). */
export const cleanName = (name: string) => name.replace(/\s+(Common Stock|Ordinary Shares|Class [A-Z] Common Stock)$/i, "").trim();

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const time = (v: unknown): Date | null => {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function mapPhase(clock: Raw | null): MarketState {
  if (!clock) return "unknown";
  if (clock.is_market_day === false) return "closed";
  switch (clock.phase) {
    case "pre":
      return "pre";
    case "core":
      return "open";
    case "post":
      return "post";
    case "overnight":
    case "closed":
      return "closed";
    default:
      return "unknown";
  }
}

interface DailyBar {
  date: string; // New York trading date
  o: number;
  h: number;
  l: number;
  c: number;
  v: number | null;
}

function toDaily(raw: unknown): DailyBar | null {
  const b = raw as Raw | null;
  const t = time(b?.t);
  const [o, h, l, c] = [num(b?.o), num(b?.h), num(b?.l), num(b?.c)];
  if (!t || o === null || h === null || l === null || c === null) return null;
  return { date: nyDate(t), o, h, l, c, v: num(b?.v) };
}

/**
 * Builds a Quote from one snapshot entry plus (optional) full-market daily bars.
 * Reference close = the last full-market daily close BEFORE the trading date of
 * the latest trade (same rule as Yahoo: a post-market price is compared with
 * the previous session's close).
 */
export function mapAlpacaQuote(
  symbol: string,
  snap: Raw,
  sipDaily: DailyBar[] | null,
  marketState: MarketState,
  name: string | null,
): Quote | null {
  const trade = snap.latestTrade as Raw | undefined;
  const price = num(trade?.p);
  const tradeTime = time(trade?.t);
  if (price === null || !tradeTime) return null;
  const tradeDate = nyDate(tradeTime);

  const iexDay = toDaily(snap.dailyBar);
  const iexPrev = toDaily(snap.prevDailyBar);
  const sipToday = sipDaily?.find((b) => b.date === tradeDate) ?? null;
  const sipBefore = sipDaily?.filter((b) => b.date < tradeDate) ?? [];
  const prevClose =
    sipBefore.at(-1)?.c ??
    (iexDay?.date === tradeDate ? (iexPrev?.c ?? null) : (iexDay?.c ?? null));

  const today = iexDay?.date === tradeDate ? iexDay : null;
  const highs = [sipToday?.h, today?.h].filter((v): v is number => v != null);
  const lows = [sipToday?.l, today?.l].filter((v): v is number => v != null);
  const change = prevClose !== null ? price - prevClose : null;

  return {
    symbol,
    name,
    currency: "USD",
    price,
    change,
    changePercent: change !== null && prevClose ? (change / prevClose) * 100 : null,
    dayHigh: highs.length ? Math.max(...highs) : null,
    dayLow: lows.length ? Math.min(...lows) : null,
    // Full-market volume up to ~15 minutes ago; IEX-only volume would be misleading.
    volume: sipToday?.v ?? null,
    priceTime: tradeTime.toISOString(),
    marketState,
    delayMinutes: 0,
  };
}

const TIMEFRAME: Record<string, string> = {
  "1m": "1Min",
  "5m": "5Min",
  "30m": "30Min",
  "1d": "1Day",
  "1wk": "1Week",
  "1mo": "1Month",
};

export function mapAlpacaBars(raw: unknown[]): HistoryBar[] {
  const out: HistoryBar[] = [];
  for (const r of raw as Raw[]) {
    const t = time(r?.t);
    const [o, h, l, c] = [num(r?.o), num(r?.h), num(r?.l), num(r?.c)];
    if (!t || o === null || h === null || l === null || c === null) continue;
    out.push({ t, open: o, high: h, low: l, close: c, volume: num(r?.v) });
  }
  return out;
}

/** Keeps only regular-session (9:30–16:00 New York) intraday bars. */
export const regularSession = (bars: HistoryBar[]) =>
  bars.filter((b) => {
    const m = nyMinuteOfDay(b.t);
    return m >= OPEN_MIN && m < CLOSE_MIN;
  });

export class AlpacaProvider implements MarketDataProvider {
  readonly name = "alpaca";
  private readonly dataUrl: string;
  private readonly tradingUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;
  private clock: { at: number; value: MarketState } | null = null;
  private daily = new Map<string, { at: number; bars: DailyBar[] }>();
  private names = new Map<string, { at: number; name: string | null }>();

  constructor(private readonly opts: AlpacaOptions) {
    this.dataUrl = (opts.dataUrl ?? "https://data.alpaca.markets").replace(/\/$/, "");
    this.tradingUrl = (opts.tradingUrl ?? "https://paper-api.alpaca.markets").replace(/\/$/, "");
    this.fetchFn = opts.fetch ?? fetch;
    this.now = opts.now ?? (() => new Date());
  }

  // ---- HTTP ----

  private async get(url: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        headers: { "APCA-API-KEY-ID": this.opts.keyId, "APCA-API-SECRET-KEY": this.opts.secretKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
    } catch (err) {
      throw new ProviderError(`Alpaca unreachable: ${err instanceof Error ? err.message : String(err)}`, true);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null; // e.g. the HTML 401 page
    }
    if (res.ok) return body;
    const msg = typeof (body as Raw | null)?.message === "string" ? ((body as Raw).message as string) : res.statusText;
    if (res.status === 401) throw new ProviderError("Alpaca rejected the API key (check ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY)", false, 401);
    if (res.status === 403) throw new ProviderError(`Alpaca refused the request: ${msg}`, false, 403);
    if (res.status === 404) throw new ProviderError(`Alpaca: ${msg}`, false, 404);
    if (res.status === 429) throw new ProviderError("Alpaca rate limit reached", true, 429);
    if (res.status >= 500) throw new ProviderError(`Alpaca server error ${res.status}`, true, res.status);
    throw new ProviderError(`Alpaca request failed (${res.status}): ${msg}`, false, res.status);
  }

  // ---- cached helpers (failures degrade to "unknown", never fail the quote) ----

  private async marketState(): Promise<MarketState> {
    const now = this.now().getTime();
    if (this.clock && now - this.clock.at < CLOCK_TTL_MS) return this.clock.value;
    try {
      const body = (await this.get(`${this.tradingUrl}/v3/clock?markets=XNYS`)) as Raw;
      const clocks = Array.isArray(body?.clocks) ? (body.clocks as Raw[]) : [];
      const value = mapPhase(clocks[0] ?? null);
      this.clock = { at: now, value };
      return value;
    } catch {
      return this.clock?.value ?? "unknown";
    }
  }

  /** Full-market daily bars for the last ~10 days, ending 16 minutes ago. */
  private async sipDaily(symbols: string[]): Promise<Map<string, DailyBar[]>> {
    const now = this.now();
    const fresh = (s: string) => {
      const e = this.daily.get(s);
      return e && now.getTime() - e.at < DAILY_TTL_MS;
    };
    const need = symbols.filter((s) => !fresh(s));
    if (need.length) {
      try {
        const start = new Date(now.getTime() - 10 * 86_400_000).toISOString().slice(0, 10);
        const end = new Date(now.getTime() - SIP_DELAY_MS).toISOString();
        const bars = await this.bars(need, "1Day", start, end, "sip");
        for (const s of need) this.daily.set(s, { at: now.getTime(), bars: (bars.get(s) ?? []).map(toDaily).filter((b): b is DailyBar => !!b) });
      } catch {
        // Keep whatever older bars we have; the snapshot's IEX bars are the fallback.
      }
    }
    return new Map(symbols.flatMap((s) => (this.daily.has(s) ? [[s, this.daily.get(s)!.bars] as const] : [])));
  }

  private async assetName(symbol: string): Promise<string | null> {
    const now = this.now().getTime();
    const e = this.names.get(symbol);
    if (e && now - e.at < NAME_TTL_MS) return e.name;
    try {
      const a = (await this.get(`${this.tradingUrl}/v2/assets/${encodeURIComponent(symbol)}`)) as Raw;
      const name = typeof a?.name === "string" ? cleanName(a.name) : null;
      this.names.set(symbol, { at: now, name });
      return name;
    } catch {
      return e?.name ?? null;
    }
  }

  /** GET /v2/stocks/bars for several symbols, following next_page_token. */
  private async bars(symbols: string[], timeframe: string, start: string, end: string, feed: "sip" | "iex") {
    const out = new Map<string, unknown[]>();
    let token: string | null = null;
    for (let page = 0; page < 50; page++) {
      const q = new URLSearchParams({ symbols: symbols.join(","), timeframe, start, end, feed, adjustment: "split", limit: "10000" });
      if (token) q.set("page_token", token);
      const body = (await this.get(`${this.dataUrl}/v2/stocks/bars?${q}`)) as Raw;
      for (const [s, list] of Object.entries((body?.bars as Raw) ?? {})) {
        if (Array.isArray(list)) out.set(s, [...(out.get(s) ?? []), ...list]);
      }
      token = typeof body?.next_page_token === "string" && body.next_page_token ? body.next_page_token : null;
      if (!token) break;
    }
    return out;
  }

  /** Snapshots; drops symbols Alpaca calls malformed and retries (one bad one fails the batch). */
  private async snapshots(symbols: string[]): Promise<Raw> {
    let list = symbols;
    for (let attempt = 0; attempt < 5 && list.length; attempt++) {
      try {
        return (await this.get(`${this.dataUrl}/v2/stocks/snapshots?${new URLSearchParams({ symbols: list.join(","), feed: "iex" })}`)) as Raw;
      } catch (err) {
        const bad = err instanceof ProviderError && err.status === 400 ? /invalid symbol: (\S+)/.exec(err.message)?.[1] : undefined;
        if (!bad || !list.includes(bad)) throw err;
        list = list.filter((s) => s !== bad);
      }
    }
    return {};
  }

  // ---- MarketDataProvider ----

  async getQuoteBatch(symbols: string[]): Promise<QuoteBatch> {
    const supported = symbols.filter(isAlpacaSymbol);
    const unavailable = symbols.filter((s) => !isAlpacaSymbol(s));
    if (!supported.length) return { quotes: [], unavailable };

    const toOurs = new Map(supported.map((s) => [toAlpacaSymbol(s), s]));
    const alp = [...toOurs.keys()];
    const [snaps, daily, state, names] = await Promise.all([
      this.snapshots(alp),
      this.sipDaily(alp),
      this.marketState(),
      Promise.all(alp.map((s) => this.assetName(s))),
    ]);
    const quotes: Quote[] = [];
    alp.forEach((a, i) => {
      const snap = snaps[a] as Raw | undefined;
      if (!snap) return;
      const q = mapAlpacaQuote(toOurs.get(a)!, snap, daily.get(a) ?? null, state, names[i] ?? null);
      if (q) quotes.push(q);
    });
    return { quotes, unavailable };
  }

  async getQuote(symbols: string[]): Promise<Quote[]> {
    return (await this.getQuoteBatch(symbols)).quotes;
  }

  async validateSymbol(symbol: string): Promise<SymbolValidation> {
    if (!isAlpacaSymbol(symbol)) return { symbol, valid: false, reason: "not_found" };
    try {
      const a = (await this.get(`${this.tradingUrl}/v2/assets/${encodeURIComponent(toAlpacaSymbol(symbol))}`)) as Raw;
      if (a?.status !== "active" || a?.class !== "us_equity") return { symbol, valid: false, reason: "not_found" };
      return { symbol, valid: true, name: typeof a.name === "string" ? cleanName(a.name) : null };
    } catch (err) {
      if (err instanceof ProviderError && err.status === 404) return { symbol, valid: false, reason: "not_found" };
      throw err;
    }
  }

  async getHistory(symbol: string, req: HistoryRequest): Promise<HistoryResult> {
    const timeframe = TIMEFRAME[req.interval];
    if (!timeframe) throw new ProviderError(`Unsupported history interval ${req.interval}`, false);
    if (!isAlpacaSymbol(symbol)) throw new ProviderError(`Alpaca has no history for ${symbol} (US stocks and ETFs only)`, false, 404);
    const alp = toAlpacaSymbol(symbol);
    const now = this.now();
    const to = req.to && req.to < now ? req.to : now;
    const sipEnd = new Date(Math.min(to.getTime(), now.getTime() - SIP_DELAY_MS));
    const intraday = timeframe.endsWith("Min");

    let bars: HistoryBar[] = [];
    if (sipEnd > req.from) {
      bars = mapAlpacaBars((await this.bars([alp], timeframe, req.from.toISOString(), sipEnd.toISOString(), "sip")).get(alp) ?? []);
    }
    if (intraday && to > sipEnd) {
      // The last 15 minutes are only available from IEX on the free plan.
      const tail = mapAlpacaBars((await this.bars([alp], timeframe, sipEnd.toISOString(), to.toISOString(), "iex")).get(alp) ?? []);
      const last = bars.at(-1)?.t.getTime() ?? -Infinity;
      bars.push(...tail.filter((b) => b.t.getTime() > last));
    }
    if (intraday) bars = regularSession(bars);
    if (bars.length === 0) throw new ProviderError(`No price history found for ${symbol}`, false, 404);

    let previousClose: number | null = null;
    if (intraday) {
      const latest = nyDate(bars.at(-1)!.t);
      const daily = (await this.sipDaily([alp])).get(alp) ?? [];
      previousClose = daily.filter((b) => b.date < latest).at(-1)?.c ?? null;
    }
    return { bars, previousClose, currency: "USD" };
  }
}
