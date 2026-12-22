/**
 * Price history for the chart panel.
 *
 * For each request it uses the recorded 1-minute snapshots in BigQuery when
 * they cover the whole range, and otherwise fetches history from the online
 * provider (Yahoo by default). Online data is shown, not stored: BigQuery
 * keeps only what the recorder captured.
 */
import { ProviderError, type MarketDataProvider } from "../providers/types.js";
import type { HistoryStore } from "../storage/types.js";
import { nyDate, rangeSpec, recordedCovers, sessionClose, sessionOpen, type Range, type RangeSpec } from "./market.js";

export interface HistoryPoint {
  /** ISO time of the point (start of its bucket). */
  t: string;
  /** Price (last trade / close in the bucket). */
  p: number;
}

export interface HistoryResponse {
  symbol: string;
  range: Range;
  source: "recorded" | "online";
  /** Where the data came from, for display. */
  sourceName: string;
  /** Why the online source was used, when it was. */
  sourceNote: string | null;
  spacing: string;
  /** 1D only: the session's 09:30–16:00 ET bounds, so the chart can use a time axis. */
  session: { start: string; end: string } | null;
  points: HistoryPoint[];
  /** 1D only: the previous session's close. */
  previousClose: number | null;
  /** The price the change is measured from (previous close for 1D, else the first point). */
  reference: number;
  change: number;
  changePercent: number | null;
  stats: { open: number; high: number; low: number; last: number };
  currency: string | null;
  asOf: string;
}

interface Bar {
  t: Date;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface HistoryServiceOptions {
  provider: MarketDataProvider;
  store?: HistoryStore;
  now?: () => Date;
  log?: (msg: string, err: unknown) => void;
}

/** Cache lifetime by range: short where the latest session can still change. */
const TTL_MS: Record<Range, number> = {
  "1D": 60_000,
  "5D": 60_000,
  "1M": 5 * 60_000,
  "6M": 30 * 60_000,
  YTD: 30 * 60_000,
  "1Y": 30 * 60_000,
  "5Y": 60 * 60_000,
  MAX: 60 * 60_000,
};
const COVERAGE_TTL_MS = 60_000;
const MAX_CACHE = 500;

export class HistoryService {
  private readonly cache = new Map<string, { at: number; value: HistoryResponse }>();
  private readonly coverageCache = new Map<string, { at: number; value: { first: Date | null; last: Date | null } }>();
  private readonly now: () => Date;
  private readonly log: (msg: string, err: unknown) => void;

  constructor(private readonly opts: HistoryServiceOptions) {
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((msg, err) => console.error(msg, err));
  }

  async get(symbol: string, range: Range): Promise<HistoryResponse> {
    const now = this.now();
    const key = `${symbol}|${range}`;
    const hit = this.cache.get(key);
    if (hit && now.getTime() - hit.at < TTL_MS[range]) return hit.value;

    const spec = rangeSpec(range, now);
    let result: HistoryResponse | null = null;
    let note: string | null = this.opts.store ? null : "Recorded history isn't enabled here.";
    if (this.opts.store) {
      try {
        const cov = await this.coverage(symbol, now);
        if (recordedCovers(spec, cov, now)) {
          result = await this.fromRecorded(symbol, spec, now);
          if (!result) note = "No recorded prices in this range.";
        } else {
          note = cov.first
            ? `Recorded prices start ${nyDate(cov.first)}, which doesn't cover this whole range.`
            : "This ticker hasn't been recorded yet.";
        }
      } catch (err) {
        this.log("history: BigQuery read failed, using online source", err);
        note = "Recorded history couldn't be read.";
      }
    }
    result ??= await this.fromOnline(symbol, spec, now, note);

    if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: now.getTime(), value: result });
    return result;
  }

  private async coverage(symbol: string, now: Date) {
    const hit = this.coverageCache.get(symbol);
    if (hit && now.getTime() - hit.at < COVERAGE_TTL_MS) return hit.value;
    const value = await this.opts.store!.coverage(symbol);
    if (this.coverageCache.size >= MAX_CACHE) this.coverageCache.delete(this.coverageCache.keys().next().value!);
    this.coverageCache.set(symbol, { at: now.getTime(), value });
    return value;
  }

  private async fromRecorded(symbol: string, spec: RangeSpec, now: Date): Promise<HistoryResponse | null> {
    const bars = await this.opts.store!.bars(symbol, spec.start, spec.end, spec.bucket);
    if (bars.length === 0) return null;
    const previousClose = spec.range === "1D" ? bars[0]!.prevClose : null;
    return build(symbol, spec, bars, {
      source: "recorded",
      sourceName: "Recorded snapshots (BigQuery)",
      sourceNote: null,
      session: spec.range === "1D" ? spec.latestSession : null,
      previousClose,
      currency: null,
      now,
    });
  }

  private async fromOnline(symbol: string, spec: RangeSpec, now: Date, note: string | null): Promise<HistoryResponse> {
    const provider = this.opts.provider;
    if (!provider.getHistory) throw new ProviderError("No online history source is configured", false);
    const res = await provider.getHistory(symbol, { from: spec.online.from, interval: spec.online.interval });
    let bars = res.bars.filter((b) => b.t.getTime() <= now.getTime());
    let session: string | null = null;
    let previousClose: number | null = null;

    if (spec.sessions) {
      // Keep the last N sessions that actually traded (handles holidays).
      const dates = [...new Set(bars.map((b) => nyDate(b.t)))];
      const keep = dates.slice(-spec.sessions.length);
      if (spec.range === "1D" && keep.length) {
        session = keep[0]!;
        // The provider's previous close is the official one, but only refers to
        // the latest session; for an older session use the last bar before it.
        const before = bars.filter((b) => nyDate(b.t) < session!);
        const isLatest = session === dates[dates.length - 1];
        previousClose = (isLatest ? res.previousClose : null) ?? (before.length ? before[before.length - 1]!.close : null);
      }
      bars = bars.filter((b) => keep.includes(nyDate(b.t)));
    } else {
      bars = bars.filter((b) => b.t.getTime() >= spec.start.getTime());
    }
    if (bars.length === 0) throw new ProviderError(`No price history found for ${symbol}`, false, 404);

    return build(symbol, spec, bars, {
      source: "online",
      sourceName: `${displayName(res.source ?? provider.name)} (online, not stored)`,
      sourceNote: note,
      session,
      previousClose,
      currency: res.currency,
      now,
    });
  }
}

const DISPLAY: Record<string, string> = { yahoo: "Yahoo Finance", alpaca: "Alpaca (backup)" };
const displayName = (name: string) => DISPLAY[name] ?? name;

function build(
  symbol: string,
  spec: RangeSpec,
  bars: Bar[],
  o: {
    source: "recorded" | "online";
    sourceName: string;
    sourceNote: string | null;
    session: string | null;
    previousClose: number | null;
    currency: string | null;
    now: Date;
  },
): HistoryResponse {
  const first = bars[0]!;
  const last = bars[bars.length - 1]!;
  const reference = spec.range === "1D" && o.previousClose !== null ? o.previousClose : first.close;
  const change = last.close - reference;
  return {
    symbol,
    range: spec.range,
    source: o.source,
    sourceName: o.sourceName,
    sourceNote: o.sourceNote,
    spacing: spec.spacing,
    session: o.session ? { start: sessionOpen(o.session).toISOString(), end: sessionClose(o.session).toISOString() } : null,
    points: bars.map((b) => ({ t: b.t.toISOString(), p: b.close })),
    previousClose: spec.range === "1D" ? o.previousClose : null,
    reference,
    change,
    changePercent: reference !== 0 ? (change / reference) * 100 : null,
    stats: {
      open: first.open,
      high: Math.max(...bars.map((b) => b.high)),
      low: Math.min(...bars.map((b) => b.low)),
      last: last.close,
    },
    currency: o.currency,
    asOf: o.now.toISOString(),
  };
}
