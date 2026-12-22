/** Price-history types, API call and the chart's geometry (pure, testable). */
import { ApiError } from "./api";

export const RANGES = ["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "MAX"] as const;
export type Range = (typeof RANGES)[number];

export const RANGE_LABEL: Record<Range, string> = {
  "1D": "1D",
  "5D": "5D",
  "1M": "1M",
  "6M": "6M",
  YTD: "YTD",
  "1Y": "1Y",
  "5Y": "5Y",
  MAX: "Max",
};

/** Phrase used after the change, e.g. "+4.25 past 5 days". */
export const RANGE_PERIOD: Record<Range, string> = {
  "1D": "today",
  "5D": "past 5 days",
  "1M": "past month",
  "6M": "past 6 months",
  YTD: "year to date",
  "1Y": "past year",
  "5Y": "past 5 years",
  MAX: "all time",
};

export interface HistoryPoint {
  t: string;
  p: number;
}

export interface HistoryData {
  symbol: string;
  range: Range;
  source: "recorded" | "online";
  sourceName: string;
  sourceNote: string | null;
  spacing: string;
  session: { start: string; end: string } | null;
  points: HistoryPoint[];
  previousClose: number | null;
  reference: number;
  change: number;
  changePercent: number | null;
  stats: { open: number; high: number; low: number; last: number };
  currency: string | null;
  asOf: string;
}

export async function fetchHistory(symbol: string, range: Range, signal?: AbortSignal): Promise<HistoryData> {
  let res: Response;
  try {
    res = await fetch(`/api/history?symbol=${encodeURIComponent(symbol)}&range=${range}`, {
      cache: "no-store",
      signal: signal ?? AbortSignal.timeout(20_000),
    });
  } catch (err) {
    if ((err as Error)?.name === "AbortError" && signal?.aborted) throw err;
    throw new ApiError("Can't reach the Market Watch server (network offline?)");
  }
  const body = (await res.json().catch(() => null)) as (HistoryData & { error?: string }) | null;
  if (!res.ok || !body) throw new ApiError(body?.error ?? `Server error ${res.status}`);
  return body;
}

// ---------- formatting (always New York time, like the exchange) ----------

const NY = "America/New_York";
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: NY, ...opts });
const fDay = fmt({ year: "numeric", month: "2-digit", day: "2-digit" });
const fMonth = fmt({ year: "numeric", month: "2-digit" });
const fYear = fmt({ year: "numeric" });
const fTime = fmt({ hour: "numeric", minute: "2-digit" });
const fHour = fmt({ hour: "numeric" });
const fShortDate = fmt({ month: "short", day: "numeric" });
const fMonthName = fmt({ month: "short" });
const fMonthYear = fmt({ month: "short", year: "numeric" });
const fFullDate = fmt({ month: "short", day: "numeric", year: "numeric" });

/** Readout text for one point: intraday ranges show the time, others the date. */
export function formatPointTime(iso: string, range: Range): string {
  const d = new Date(iso);
  if (range === "1D") return `${fTime.format(d)} ET`;
  if (range === "5D" || range === "1M") return `${fShortDate.format(d)}, ${fTime.format(d)} ET`;
  if (range === "MAX") return fMonthYear.format(d);
  return fFullDate.format(d);
}

// ---------- geometry ----------

export interface Box {
  width: number;
  height: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Tick {
  value: number;
  pos: number;
  label: string;
}

export interface ChartGeometry {
  xs: number[];
  ys: number[];
  /** SVG path for the line; a new sub-path ("M") starts after a data gap. */
  line: string;
  /** Closed path under the line, for the light fill. */
  area: string;
  yTicks: Tick[];
  xTicks: Tick[];
  /** y of the previous-close line (1D), if any. */
  prevY: number | null;
  yOf: (p: number) => number;
}

/** "Nice" tick step (1, 2, 2.5 or 5 × 10^n) giving about `count` ticks. */
export function niceStep(span: number, count = 4): number {
  if (!(span > 0)) return 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const r = raw / mag;
  const m = r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10;
  return m * mag;
}

export function yScale(values: number[], count = 4) {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.01 || 1;
    lo -= pad;
    hi += pad;
  }
  const step = niceStep(hi - lo, count);
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
  return { min, max, step, ticks };
}

/** Group key used to place x-axis labels at period boundaries. */
function axisKey(d: Date, range: Range): string {
  switch (range) {
    case "5D":
    case "1M":
      return fDay.format(d);
    case "6M":
    case "YTD":
    case "1Y":
      return fMonth.format(d);
    default:
      return fYear.format(d);
  }
}

function axisLabel(d: Date, range: Range): string {
  switch (range) {
    case "5D":
    case "1M":
      return fShortDate.format(d);
    case "6M":
    case "YTD":
    case "1Y":
      return fMonthName.format(d);
    default:
      return fYear.format(d);
  }
}

/** Largest gap between consecutive points that still counts as continuous (1D, time axis). */
export const GAP_MS = 3 * 60_000;

export function buildChart(data: Pick<HistoryData, "points" | "session" | "previousClose" | "range">, box: Box, maxXTicks = 6): ChartGeometry {
  const pts = data.points;
  const plotW = box.width - box.left - box.right;
  const plotH = box.height - box.top - box.bottom;
  const times = pts.map((p) => Date.parse(p.t));

  // 1D uses a real time axis over the whole session (the line stops at the
  // latest minute while the market is open). Longer ranges space points
  // evenly, which hides nights, weekends and holidays, as most charts do.
  let xOfIndex: (i: number) => number;
  let xTicks: Tick[] = [];
  if (data.session) {
    const s = Date.parse(data.session.start);
    const e = Date.parse(data.session.end);
    const xOfTime = (t: number) => box.left + ((t - s) / (e - s)) * plotW;
    xOfIndex = (i) => xOfTime(times[i]!);
    for (let t = s + 30 * 60_000; t <= e; t += 60 * 60_000) {
      const hour = new Date(t);
      // Every other hour, starting at 10 AM: 10, 12, 2, 4.
      if (Math.round((t - s) / 3_600_000 - 0.5) % 2 === 0) xTicks.push({ value: t, pos: xOfTime(t), label: fHour.format(hour) });
    }
  } else {
    const n = Math.max(pts.length - 1, 1);
    xOfIndex = (i) => box.left + (i / n) * plotW;
    const bounds: number[] = [];
    let prevKey = "";
    pts.forEach((p, i) => {
      const key = axisKey(new Date(p.t), data.range);
      if (key !== prevKey) {
        if (i > 0) bounds.push(i);
        prevKey = key;
      }
    });
    const every = Math.max(1, Math.ceil(bounds.length / maxXTicks));
    xTicks = bounds
      .filter((_, k) => k % every === 0)
      .map((i) => ({ value: times[i]!, pos: xOfIndex(i), label: axisLabel(new Date(times[i]!), data.range) }));
  }

  const values = pts.map((p) => p.p);
  if (data.previousClose !== null) values.push(data.previousClose);
  const scale = yScale(values.length ? values : [0]);
  const yOf = (p: number) => box.top + (1 - (p - scale.min) / (scale.max - scale.min)) * plotH;
  const decimals = Number.isInteger(scale.step) ? 0 : scale.step < 0.1 ? 3 : scale.step < 1 ? 2 : 1;
  const yTicks = scale.ticks.map((v) => ({ value: v, pos: yOf(v), label: v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) }));

  const xs = pts.map((_, i) => xOfIndex(i));
  const ys = pts.map((p) => yOf(p.p));
  let line = "";
  let area = "";
  const baseY = box.top + plotH;
  let segStart = 0;
  const closeArea = (from: number, to: number) => {
    if (to < from) return;
    area += `M${xs[from]!.toFixed(1)},${baseY}`;
    for (let i = from; i <= to; i++) area += `L${xs[i]!.toFixed(1)},${ys[i]!.toFixed(1)}`;
    area += `L${xs[to]!.toFixed(1)},${baseY}Z`;
  };
  pts.forEach((_, i) => {
    const gap = data.session && i > 0 && times[i]! - times[i - 1]! > GAP_MS;
    if (i === 0 || gap) {
      if (gap) closeArea(segStart, i - 1);
      segStart = i;
      line += `M${xs[i]!.toFixed(1)},${ys[i]!.toFixed(1)}`;
    } else {
      line += `L${xs[i]!.toFixed(1)},${ys[i]!.toFixed(1)}`;
    }
  });
  if (pts.length) closeArea(segStart, pts.length - 1);

  return { xs, ys, line, area, yTicks, xTicks, prevY: data.previousClose !== null ? yOf(data.previousClose) : null, yOf };
}

/** Index of the point whose x is nearest to `x` (xs ascending). */
export function nearestIndex(xs: number[], x: number): number {
  if (xs.length === 0) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= x) lo = mid;
    else hi = mid;
  }
  return Math.abs(xs[lo]! - x) <= Math.abs(xs[hi]! - x) ? lo : hi;
}
