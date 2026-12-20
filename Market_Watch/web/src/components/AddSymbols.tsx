import { useId, useState, type FormEvent } from "react";
import { ApiError, validateSymbols } from "../lib/api";
import { partitionNewSymbols, SYMBOL_PATTERN } from "../lib/symbols";
import type { SymbolValidation } from "../lib/types";

const REASON: Record<NonNullable<SymbolValidation["reason"]>, string> = {
  bad_format: "not a valid ticker format",
  not_found: "not found (invalid or delisted)",
  no_price: "no price data (possibly delisted)",
};

interface Props {
  existing: string[];
  onAdd: (items: { symbol: string; name: string | null }[]) => void;
}

export function AddSymbols({ existing, onAdd }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [added, setAdded] = useState<string | null>(null);
  const errId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors([]);
    setAdded(null);
    const { toCheck, duplicates } = partitionNewSymbols(text, existing);
    const errs = duplicates.map((s) => `${s}: already in your watchlist`);
    if (toCheck.length === 0) {
      setErrors(errs.length ? errs : ["Enter one or more ticker symbols, e.g. AAPL, MSFT"]);
      return;
    }
    const local = toCheck.filter((s) => SYMBOL_PATTERN.test(s));
    errs.push(...toCheck.filter((s) => !SYMBOL_PATTERN.test(s)).map((s) => `${s}: ${REASON.bad_format}`));

    if (local.length) {
      setBusy(true);
      try {
        const results = await validateSymbols(local);
        const ok = results.filter((r) => r.valid);
        errs.push(...results.filter((r) => !r.valid).map((r) => `${r.symbol}: ${REASON[r.reason ?? "not_found"]}`));
        if (ok.length) {
          onAdd(ok.map((r) => ({ symbol: r.symbol, name: r.name ?? null })));
          setAdded(`Added ${ok.map((r) => r.symbol).join(", ")}`);
        }
        // Keep only the rejected symbols in the box so the user can fix them.
        const bad = results.filter((r) => !r.valid).map((r) => r.symbol);
        setText(bad.join(", "));
      } catch (err) {
        errs.push(err instanceof ApiError ? err.message : "Couldn't validate symbols; try again.");
      } finally {
        setBusy(false);
      }
    }
    setErrors(errs);
  }

  return (
    <form className="add" onSubmit={submit} noValidate>
      <label htmlFor="symbols-input">Add tickers</label>
      <div className="add-row">
        <input
          id="symbols-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="AAPL, MSFT TSLA"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={errors.length > 0}
          aria-describedby={errors.length ? errId : undefined}
        />
        <button type="submit" disabled={busy}>{busy ? "Checking…" : "Add"}</button>
      </div>
      <div aria-live="polite">
        {errors.length > 0 && (
          <ul id={errId} className="field-errors" role="alert">
            {errors.map((m) => <li key={m}>{m}</li>)}
          </ul>
        )}
        {added && <p className="field-ok">{added}</p>}
      </div>
    </form>
  );
}
