import { Fragment, useEffect, useRef, useState } from "react";
import { formatPrice, formatSigned, formatTime, formatVolume, MARKET_STATE_LABEL } from "../lib/format";
import type { LevelKind, Quote, Side, WatchItem } from "../lib/types";
import { LevelsEditor } from "./LevelsEditor";

interface Props {
  item: WatchItem;
  quote: Quote | undefined;
  status: "ok" | "notFound" | "pending";
  index: number;
  count: number;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onSaveLevels: (side: Side, stop: number | null, target: number | null) => void;
  onSetState: (kind: LevelKind, state: "armed" | "disarmed") => void;
  /** True while this ticker's chart is open. */
  chartOpen: boolean;
  onToggleChart: () => void;
}

function useFlash(price: number | undefined) {
  const prev = useRef(price);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = price;
    if (before === undefined || price === undefined || before === price) return;
    setFlash(price > before ? "up" : "down");
    const t = setTimeout(() => setFlash(null), 1200);
    return () => clearTimeout(t);
  }, [price]);
  return flash;
}

function LevelBadge({ kind, item, onSetState }: { kind: LevelKind; item: WatchItem; onSetState: Props["onSetState"] }) {
  const level = item[kind];
  if (!level) return null;
  const label = kind === "stop" ? "Stop" : "Target";
  return (
    <div className={`level level-${level.state}`}>
      <span>{label} {formatPrice(level.value)}</span>{" "}
      <span className="badge">{level.state === "armed" ? "● Armed" : level.state === "triggered" ? "✔ Triggered" : "○ Disarmed"}</span>{" "}
      {level.state === "armed" ? (
        <button type="button" className="link" onClick={() => onSetState(kind, "disarmed")} aria-label={`Disarm ${item.symbol} ${label}`}>Disarm</button>
      ) : (
        <button type="button" className="link" onClick={() => onSetState(kind, "armed")} aria-label={`Re-arm ${item.symbol} ${label}`}>Re-arm</button>
      )}
    </div>
  );
}

export function QuoteRow({ item, quote, status, index, count, onMove, onRemove, onSaveLevels, onSetState, chartOpen, onToggleChart }: Props) {
  const [editing, setEditing] = useState(false);
  const flash = useFlash(quote?.price);
  const dir = quote?.change == null ? 0 : Math.sign(quote.change);
  const dirClass = dir > 0 ? "up" : dir < 0 ? "down" : "flat";
  const arrow = dir > 0 ? "▲" : dir < 0 ? "▼" : "▬";
  const dirText = dir > 0 ? "up" : dir < 0 ? "down" : "unchanged";

  return (
    <Fragment>
      <tr className={flash ? `flash-${flash}` : undefined}>
        <th scope="row">
          <button
            type="button"
            className="sym sym-button"
            onClick={onToggleChart}
            aria-pressed={chartOpen}
            aria-label={`${chartOpen ? "Hide" : "Show"} price chart for ${item.symbol}`}
            title="Show price history"
          >
            {item.symbol} <span aria-hidden="true" className="chart-icon">📈</span>
          </button>
          <div className="name">{quote?.name ?? item.name ?? ""}</div>
        </th>
        {status === "ok" && quote ? (
          <>
            <td className="num price c-price">
              {formatPrice(quote.price, quote.currency)}
              {flash && <span className="sr-only"> price moved {flash}</span>}
            </td>
            <td className={`num c-change ${dirClass}`}>
              <span aria-hidden="true">{arrow} </span>
              <span className="sr-only">{dirText} </span>
              {formatSigned(quote.change)}
            </td>
            <td className={`num c-pct ${dirClass}`}>{formatSigned(quote.changePercent, "%")}</td>
            <td className="num c-range" data-label="Day high / low">{formatPrice(quote.dayHigh)} / {formatPrice(quote.dayLow)}</td>
            <td className="num c-vol" data-label="Volume">{formatVolume(quote.volume)}</td>
            <td className="c-state">
              <span className={`state state-${quote.marketState}`}>{MARKET_STATE_LABEL[quote.marketState]}</span>
              {quote.delayMinutes ? <div className="name">delayed {quote.delayMinutes}m</div> : null}
            </td>
            <td className="c-time" data-label="Last trade"><time dateTime={quote.priceTime ?? undefined}>{formatTime(quote.priceTime)}</time></td>
          </>
        ) : (
          <td colSpan={7} className="muted c-missing">
            {status === "notFound"
              ? "No data: symbol not found by the provider (it may have been delisted)."
              : "Waiting for data…"}
          </td>
        )}
        <td className="c-alerts">
          <LevelBadge kind="stop" item={item} onSetState={onSetState} />
          <LevelBadge kind="target" item={item} onSetState={onSetState} />
          {!item.stop && !item.target && <span className="muted">None</span>}
          {(item.stop || item.target) && <div className="name">{item.side === "long" ? "Long" : "Short"}</div>}
        </td>
        <td className="actions">
          <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing} aria-label={`Edit alerts for ${item.symbol}`}>Alerts</button>
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move ${item.symbol} up`}>↑</button>
          <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={`Move ${item.symbol} down`}>↓</button>
          <button type="button" onClick={onRemove} aria-label={`Remove ${item.symbol}`}>✕</button>
        </td>
      </tr>
      {editing && (
        <tr className="editor-row">
          <td colSpan={10}>
            <LevelsEditor
              item={item}
              price={quote?.price ?? null}
              onSave={(side, stop, target) => onSaveLevels(side, stop, target)}
              onClose={() => setEditing(false)}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}
