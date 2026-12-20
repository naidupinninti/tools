import { useState, type FormEvent } from "react";
import { checkLevels, parseLevelInput } from "../lib/levels";
import type { Side, WatchItem } from "../lib/types";

interface Props {
  item: WatchItem;
  price: number | null;
  onSave: (side: Side, stop: number | null, target: number | null) => void;
  onClose: () => void;
}

export function LevelsEditor({ item, price, onSave, onClose }: Props) {
  const [side, setSide] = useState<Side>(item.side);
  const [stop, setStop] = useState(item.stop ? String(item.stop.value) : "");
  const [target, setTarget] = useState(item.target ? String(item.target.value) : "");
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const p = `lv-${item.symbol}`;

  function submit(e: FormEvent) {
    e.preventDefault();
    const s = parseLevelInput(stop);
    const t = parseLevelInput(target);
    const errs: string[] = [];
    if (s === "invalid") errs.push("Stop must be a positive number (or blank).");
    if (t === "invalid") errs.push("Target must be a positive number (or blank).");
    if (errs.length) return setErrors(errs);
    const check = checkLevels(side, price, s as number | null, t as number | null);
    setErrors(check.errors);
    setWarnings(check.warnings);
    if (check.errors.length === 0) onSave(side, s as number | null, t as number | null);
  }

  return (
    <form className="levels" onSubmit={submit} aria-label={`Alert levels for ${item.symbol}`}>
      <fieldset>
        <legend>Position side</legend>
        {(["long", "short"] as const).map((v) => (
          <label key={v} className="radio">
            <input type="radio" name={`${p}-side`} value={v} checked={side === v} onChange={() => setSide(v)} />
            {v === "long" ? "Long" : "Short"}
          </label>
        ))}
      </fieldset>
      <label htmlFor={`${p}-stop`}>Stop</label>
      <input id={`${p}-stop`} inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} placeholder="optional" />
      <label htmlFor={`${p}-target`}>Target</label>
      <input id={`${p}-target`} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="optional" />
      <button type="submit">Save alerts</button>
      <button type="button" className="secondary" onClick={onClose}>Close</button>
      <p className="hint">
        {side === "long"
          ? "Long: stop fires when price ≤ stop, target when price ≥ target."
          : "Short: stop fires when price ≥ stop, target when price ≤ target."}
        {" "}Each alert fires once, then stays “triggered” until you re-arm it.
      </p>
      <div aria-live="polite">
        {errors.length > 0 && <ul className="field-errors" role="alert">{errors.map((m) => <li key={m}>{m}</li>)}</ul>}
        {warnings.length > 0 && <ul className="field-warn">{warnings.map((m) => <li key={m}>⚠ {m}</li>)}</ul>}
      </div>
    </form>
  );
}
