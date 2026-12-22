import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatPrice, formatSigned } from "../lib/format";
import {
  buildChart,
  fetchHistory,
  formatPointTime,
  nearestIndex,
  RANGE_LABEL,
  RANGE_PERIOD,
  RANGES,
  type HistoryData,
  type Range,
} from "../lib/history";

interface Props {
  symbol: string;
  name: string | null;
  onClose: () => void;
}

const HEIGHT = 300;
const BOX = { left: 8, right: 64, top: 12, bottom: 28 };
const LIVE_REFRESH_MS = 60_000;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth || 720);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function HistoryPanel({ symbol, name, onClose }: Props) {
  const [range, setRange] = useState<Range>("1D");
  const [data, setData] = useState<HistoryData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [wrapRef, width] = useWidth();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const ids = useId();

  useEffect(() => {
    headingRef.current?.focus();
  }, [symbol]);

  useEffect(() => setHover(null), [symbol, range]);

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    setLoading(true);
    setError(null);
    fetchHistory(symbol, range, ctrl.signal)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setData(null);
        setError(err.name === "AbortError" ? "The server took too long to answer." : err.message);
        setLoading(false);
      });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [symbol, range, reload]);

  // Keep 1D/5D current while the page is visible.
  useEffect(() => {
    if (range !== "1D" && range !== "5D") return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setReload((n) => n + 1);
    }, LIVE_REFRESH_MS);
    return () => clearInterval(id);
  }, [range]);

  const box = useMemo(() => ({ width, height: HEIGHT, ...BOX }), [width]);
  const geo = useMemo(() => (data && data.points.length ? buildChart(data, box) : null), [data, box]);

  // Labels follow the loaded data, which lags `range` while a new range loads.
  const shownRange = data?.range ?? range;
  const up = (data?.change ?? 0) >= 0;
  const tone = up ? "up" : "down";
  const arrow = up ? "▲" : "▼";
  const sel = hover !== null && data ? data.points[hover] : null;
  const shownPrice = sel ? sel.p : data?.stats.last ?? null;
  const selChange = sel && data ? sel.p - data.reference : null;

  const onPointer = useCallback(
    (e: PointerEvent<SVGSVGElement>) => {
      if (!geo) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * box.width;
      setHover(nearestIndex(geo.xs, x));
    },
    [geo, box.width],
  );

  const onChartKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (!data || !data.points.length) return;
    const n = data.points.length;
    const step = e.shiftKey ? Math.max(1, Math.round(n / 20)) : 1;
    const cur = hover ?? n - 1;
    let next: number | null = cur;
    if (e.key === "ArrowLeft") next = Math.max(0, cur - step);
    else if (e.key === "ArrowRight") next = Math.min(n - 1, cur + step);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Escape") next = null;
    else return;
    e.preventDefault();
    setHover(next);
  };

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    let j = i;
    if (e.key === "ArrowRight") j = (i + 1) % RANGES.length;
    else if (e.key === "ArrowLeft") j = (i - 1 + RANGES.length) % RANGES.length;
    else if (e.key === "Home") j = 0;
    else if (e.key === "End") j = RANGES.length - 1;
    else return;
    e.preventDefault();
    setRange(RANGES[j]!);
    tabRefs.current[j]?.focus();
  };

  return (
    <section className="price-history" aria-labelledby={`${ids}-h`}>
      <div className="section-head">
        <h2 id={`${ids}-h`} ref={headingRef} tabIndex={-1}>
          {symbol} <span className="muted history-name">{name ?? ""}</span>
        </h2>
        <button type="button" onClick={onClose} aria-label={`Close ${symbol} chart`}>✕ Close</button>
      </div>

      <div className="history-quote" aria-live="polite">
        <span className="history-price">{shownPrice !== null ? formatPrice(shownPrice, data?.currency) : "—"}</span>
        {data && (
          <span className={`history-change ${sel ? (selChange! >= 0 ? "up" : "down") : tone}`}>
            <span aria-hidden="true">{sel ? (selChange! >= 0 ? "▲" : "▼") : arrow} </span>
            {sel ? (
              <>
                {formatSigned(selChange)} ({formatSigned(data.reference ? (selChange! / data.reference) * 100 : null, "%")}) · {formatPointTime(sel.t, shownRange)}
              </>
            ) : (
              <>
                {formatSigned(data.change)} ({formatSigned(data.changePercent, "%")}) {RANGE_PERIOD[shownRange]}
              </>
            )}
          </span>
        )}
      </div>

      <div className="range-tabs" role="tablist" aria-label="Chart range">
        {RANGES.map((r, i) => (
          <button
            key={r}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${ids}-tab-${r}`}
            aria-selected={r === range}
            aria-controls={`${ids}-panel`}
            tabIndex={r === range ? 0 : -1}
            className={r === range ? "active" : undefined}
            onClick={() => setRange(r)}
            onKeyDown={(e) => onTabKey(e, i)}
          >
            {RANGE_LABEL[r]}
          </button>
        ))}
      </div>

      <div id={`${ids}-panel`} role="tabpanel" aria-labelledby={`${ids}-tab-${range}`} ref={wrapRef} className="chart-wrap" aria-busy={loading}>
        {error ? (
          <div className="chart-msg">
            <p>{error}</p>
            <button type="button" onClick={() => setReload((n) => n + 1)}>Try again</button>
          </div>
        ) : !geo ? (
          <div className="chart-msg muted">{loading ? "Loading chart…" : "No price history for this range."}</div>
        ) : (
          <svg
            className={`chart ${tone}${loading ? " loading" : ""}`}
            viewBox={`0 0 ${box.width} ${box.height}`}
            width="100%"
            height={box.height}
            role="img"
            aria-label={`${symbol} price, ${RANGE_PERIOD[shownRange]}: from ${formatPrice(data!.points[0]!.p)} to ${formatPrice(data!.stats.last)}, low ${formatPrice(data!.stats.low)}, high ${formatPrice(data!.stats.high)}. Use the left and right arrow keys to read individual prices.`}
            tabIndex={0}
            onPointerMove={onPointer}
            onPointerLeave={() => setHover(null)}
            onKeyDown={onChartKey}
            onBlur={() => setHover(null)}
          >
            <defs>
              <linearGradient id={`${ids}-fill`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.25" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
              </linearGradient>
            </defs>
            {geo.yTicks.map((t) => (
              <g key={t.value}>
                <line className="grid" x1={box.left} x2={box.width - box.right} y1={t.pos} y2={t.pos} />
                <text className="axis" x={box.width - box.right + 6} y={t.pos + 4}>{t.label}</text>
              </g>
            ))}
            {geo.xTicks.map((t) => (
              <text key={t.value} className="axis" x={t.pos} y={box.height - 8} textAnchor="middle">{t.label}</text>
            ))}
            {geo.prevY !== null && (
              <g>
                <line className="prev" x1={box.left} x2={box.width - box.right} y1={geo.prevY} y2={geo.prevY} />
                <text className="axis prev-label" x={box.width - box.right - 4} y={geo.prevY - 5} textAnchor="end">
                  Prev close {formatPrice(data!.previousClose)}
                </text>
              </g>
            )}
            <path d={geo.area} fill={`url(#${ids}-fill)`} stroke="none" />
            <path d={geo.line} className="line" fill="none" />
            {hover !== null && geo.xs[hover] !== undefined && (
              <g>
                <line className="cross" x1={geo.xs[hover]} x2={geo.xs[hover]} y1={box.top} y2={box.height - box.bottom} />
                <circle cx={geo.xs[hover]} cy={geo.ys[hover]} r={4} className="dot" />
              </g>
            )}
          </svg>
        )}
      </div>

      {data && (
        <>
          <dl className="history-stats">
            <div><dt>Open</dt><dd>{formatPrice(data.stats.open)}</dd></div>
            <div><dt>High</dt><dd>{formatPrice(data.stats.high)}</dd></div>
            <div><dt>Low</dt><dd>{formatPrice(data.stats.low)}</dd></div>
            {data.previousClose !== null && <div><dt>Prev close</dt><dd>{formatPrice(data.previousClose)}</dd></div>}
          </dl>
          <p className="small muted history-source">
            <span className={`source-badge source-${data.source}`}>{data.source === "recorded" ? "Recorded" : "Online"}</span>{" "}
            {data.sourceName} · a point every {data.spacing} · times in New York (ET)
            {data.sourceNote ? <><br />{data.sourceNote}</> : null}
          </p>
        </>
      )}
    </section>
  );
}
