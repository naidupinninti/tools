/**
 * US market-time helpers and chart range windows. Pure functions (no I/O),
 * all in New York time. Weekends are skipped; exchange holidays are not
 * modelled, so on a holiday BigQuery looks "incomplete" and the history
 * service falls back to the online source, which returns the last real session.
 */

import type { HistoryBucket } from "../storage/types.js";

export const NY = "America/New_York";
export const RANGES = ["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "MAX"] as const;
export type Range = (typeof RANGES)[number];

export const isRange = (v: unknown): v is Range => typeof v === "string" && (RANGES as readonly string[]).includes(v);

const OPEN_MIN = 9 * 60 + 30;
const CLOSE_MIN = 16 * 60;

const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: NY,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function nyParts(d: Date) {
  const p: Record<string, number> = {};
  for (const { type, value } of partsFmt.formatToParts(d)) if (type !== "literal") p[type] = Number(value);
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** New York calendar date of an instant, as YYYY-MM-DD. */
export function nyDate(d: Date): string {
  const p = nyParts(d);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Minutes since New York midnight. */
export function nyMinuteOfDay(d: Date): number {
  const p = nyParts(d);
  return p.hour * 60 + p.minute;
}

/** UTC instant for a New York wall-clock time on a date (DST-aware). */
export function nyWallTime(date: string, minuteOfDay: number): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
  const offset = (t: number) => {
    const p = nyParts(new Date(t));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  let t = guess - offset(guess);
  const second = offset(t);
  if (guess - second !== t) t = guess - second;
  return new Date(t);
}

export const sessionOpen = (date: string) => nyWallTime(date, OPEN_MIN);
export const sessionClose = (date: string) => nyWallTime(date, CLOSE_MIN);

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Adds calendar months, clamping the day (e.g. Mar 31 − 1 month → Feb 28). */
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

export const isWeekday = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
};

export function weekdayOnOrAfter(date: string): string {
  let d = date;
  while (!isWeekday(d)) d = addDays(d, 1);
  return d;
}

/** The most recent weekday whose regular session has started (today once it's 9:30 ET). */
export function latestSessionDate(now: Date): string {
  const today = nyDate(now);
  if (isWeekday(today) && nyMinuteOfDay(now) >= OPEN_MIN) return today;
  let d = addDays(today, -1);
  while (!isWeekday(d)) d = addDays(d, -1);
  return d;
}

/** The last `n` weekdays up to and including `latest`, oldest first. */
export function lastWeekdays(latest: string, n: number): string[] {
  const out: string[] = [];
  let d = latest;
  while (out.length < n) {
    if (isWeekday(d)) out.unshift(d);
    d = addDays(d, -1);
  }
  return out;
}

export type Bucket = HistoryBucket;
export type OnlineInterval = "1m" | "5m" | "30m" | "1d" | "1wk" | "1mo";

export interface RangeSpec {
  range: Range;
  /** Latest weekday session (today once the market has opened). */
  latestSession: string;
  /** For 1D/5D: the sessions shown, oldest first. */
  sessions: string[] | null;
  start: Date;
  end: Date;
  bucket: Bucket;
  /** Human label for the point spacing. */
  spacing: string;
  online: { interval: OnlineInterval; from: Date };
}

/** Chart window and point spacing for a range, as of `now`. */
export function rangeSpec(range: Range, now: Date): RangeSpec {
  const latest = latestSessionDate(now);
  const base = { range, latestSession: latest, end: now };
  // Starts that fall on a weekend roll forward to the next session's open.
  const from = (date: string) => sessionOpen(weekdayOnOrAfter(date));
  switch (range) {
    case "1D":
      return {
        ...base,
        sessions: [latest],
        start: sessionOpen(latest),
        end: sessionClose(latest),
        bucket: { kind: "minutes", minutes: 1 },
        spacing: "1 minute",
        // A few days back so a holiday still yields the previous session and its close.
        online: { interval: "1m", from: sessionOpen(addDays(latest, -6)) },
      };
    case "5D": {
      const sessions = lastWeekdays(latest, 5);
      return {
        ...base,
        sessions,
        start: sessionOpen(sessions[0]!),
        end: sessionClose(latest),
        bucket: { kind: "minutes", minutes: 5 },
        spacing: "5 minutes",
        online: { interval: "5m", from: sessionOpen(addDays(sessions[0]!, -7)) },
      };
    }
    case "1M": {
      const start = from(addMonths(latest, -1));
      return { ...base, sessions: null, start, bucket: { kind: "minutes", minutes: 30 }, spacing: "30 minutes", online: { interval: "30m", from: start } };
    }
    case "6M":
    case "YTD":
    case "1Y": {
      const date = range === "6M" ? addMonths(latest, -6) : range === "1Y" ? addMonths(latest, -12) : `${latest.slice(0, 4)}-01-01`;
      const start = from(date);
      return { ...base, sessions: null, start, bucket: { kind: "day" }, spacing: "1 day", online: { interval: "1d", from: start } };
    }
    case "5Y": {
      const start = from(addMonths(latest, -60));
      return { ...base, sessions: null, start, bucket: { kind: "week" }, spacing: "1 week", online: { interval: "1wk", from: start } };
    }
    case "MAX":
      return { ...base, sessions: null, start: new Date(0), bucket: { kind: "month" }, spacing: "1 month", online: { interval: "1mo", from: new Date(0) } };
  }
}

export interface Coverage {
  first: Date | null;
  last: Date | null;
}

/** Allowed lateness of the first/last recorded minute before BigQuery counts as incomplete. */
export const START_GRACE_MS = 5 * 60_000;
export const END_GRACE_MS = 10 * 60_000;

/**
 * True when the recorded data covers the whole window: recording had started
 * by the window's first session open, and it is current up to the latest
 * session (or up to now, while the market is open).
 */
export function recordedCovers(spec: RangeSpec, cov: Coverage, now: Date): boolean {
  if (!cov.first || !cov.last) return false;
  if (cov.first.getTime() > spec.start.getTime() + START_GRACE_MS) return false;
  const needUntil = Math.min(now.getTime(), sessionClose(spec.latestSession).getTime()) - END_GRACE_MS;
  return cov.last.getTime() >= needUntil;
}
