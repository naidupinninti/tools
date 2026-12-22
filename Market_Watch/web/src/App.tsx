import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError,
  clearServerEvents,
  fetchQuotes,
  fireServerAlert,
  getPushKey,
  getServerAlerts,
  getServerWatchlist,
  importServerAlerts,
  putServerAlert,
  putServerWatchlist,
  setServerAlertState,
} from "./lib/api";
import { applyServerItems, takeUnseen, toImportItems } from "./lib/cloudAlerts";
import { pushSupport, registerServiceWorker } from "./lib/push";
import { formatTime } from "./lib/format";
import {
  notificationPermission,
  playBeep,
  requestPermissionIfNeeded,
  showBrowserNotification,
  type NotifyPermission,
} from "./lib/notify";
import { freshAtClientTime, isStale } from "./lib/staleness";
import {
  appendHistory,
  loadHistory,
  loadSound,
  loadWatchlist,
  saveHistory,
  saveSound,
  saveWatchlist,
} from "./lib/storage";
import { evaluateWatchlist, setLevelState } from "./lib/triggers";
import type { AlertEvent, LevelKind, Quote, Side, WatchItem } from "./lib/types";
import { useNow, usePolling } from "./hooks/usePolling";
import { AddSymbols } from "./components/AddSymbols";
import { AlertHistory } from "./components/AlertHistory";
import { QuoteRow } from "./components/QuoteRow";
import { HistoryPanel } from "./components/HistoryPanel";
import { Toasts } from "./components/Toasts";
import { PushSettings } from "./components/PushSettings";
import { signOutHere } from "./lib/account";

/** Screen-reader text for the Access requests link. */
export function requestsLabel(pending: number): string {
  return pending === 0 ? "Access requests" : `Access requests, ${pending} waiting`;
}

const REFRESH_MS = Math.max(1000, Number(import.meta.env.VITE_REFRESH_INTERVAL_MS) || 15_000);
const MAX_TOASTS = 5;

/** `account`: the signed-in user, or null when the server has no accounts (local run). */
export function App({ account = null }: { account?: { email: string; isAdmin: boolean; pendingRequests?: number } | null }) {
  // Watchlist lives in a ref as well as state so alert evaluation always sees
  // the latest armed/triggered flags synchronously (no double-fires).
  const [watchlist, setWatchlistState] = useState<WatchItem[]>(loadWatchlist);
  const listRef = useRef(watchlist);
  const updateList = useCallback((fn: (l: WatchItem[]) => WatchItem[]) => {
    const next = fn(listRef.current);
    if (next === listRef.current) return;
    listRef.current = next;
    setWatchlistState(next);
    saveWatchlist(next);
  }, []);

  const [quotes, setQuotes] = useState<Map<string, Quote>>(new Map());
  const quotesRef = useRef(quotes);
  const [notFound, setNotFound] = useState<Set<string>>(new Set());
  const [lastFreshAt, setLastFreshAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [toasts, setToasts] = useState<AlertEvent[]>([]);
  const [history, setHistoryState] = useState<AlertEvent[]>(loadHistory);
  const historyRef = useRef(history);
  const [sound, setSoundState] = useState(loadSound);
  const soundRef = useRef(sound);
  const [perm, setPerm] = useState<NotifyPermission>(notificationPermission);
  const now = useNow(1000);
  const [chartSymbol, setChartSymbol] = useState<string | null>(null);
  const chartItem = chartSymbol ? watchlist.find((w) => w.symbol === chartSymbol) : undefined;

  // ---- cloud alerts (server keeps the levels, checks them each minute and
  // pushes to subscribed devices). Off on a local run without BigQuery.
  const cloudAlerts = useRef(false);
  const seenEvents = useRef(new Set<string>());
  const pushOn = useRef(false); // this device gets push, so skip the page's own OS notification
  const [pushKey, setPushKey] = useState<string | null>(null);
  const [alertSyncError, setAlertSyncError] = useState<string | null>(null);
  // All alert writes go through one queue so the server sees them in order
  // (e.g. "set target" always lands before "target hit").
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const pendingWrites = useRef(0);
  const lastLocalChange = useRef(0);
  const queueWrite = useCallback(<T,>(fn: () => Promise<T>): Promise<T> => {
    pendingWrites.current++;
    lastLocalChange.current = Date.now();
    const p = writeQueue.current.then(fn, fn);
    writeQueue.current = p.catch(() => undefined).finally(() => {
      pendingWrites.current--;
      lastLocalChange.current = Date.now();
    });
    return p;
  }, []);

  const fire = useCallback((events: AlertEvent[]) => {
    if (!events.length) return;
    setToasts((t) => [...events, ...t].slice(0, MAX_TOASTS));
    const known = new Set(historyRef.current.map((e) => e.id));
    const h = appendHistory(historyRef.current, events.filter((e) => !known.has(e.id)));
    historyRef.current = h;
    setHistoryState(h);
    saveHistory(h);
    let osShown = pushOn.current; // the push itself is the system notification
    if (!pushOn.current) for (const e of events) osShown = showBrowserNotification(e) || osShown;
    if (!osShown && soundRef.current) playBeep();
    setPerm(notificationPermission());
  }, []);

  const evaluate = useCallback(
    (qmap: Map<string, Quote>) => {
      const prices = new Map([...qmap].map(([s, q]) => [s, q.price] as const));
      const r = evaluateWatchlist(listRef.current, prices);
      if (!r.events.length) return;
      updateList(() => r.items);
      if (!cloudAlerts.current) return fire(r.events);
      // Cloud mode: the server decides who fired first, so the phone and this
      // page never alert twice for one crossing.
      for (const e of r.events) {
        queueWrite(() => fireServerAlert({ symbol: e.symbol, kind: e.kind, level: e.level, price: e.price }))
          .then((res) => {
            if (res.fired && res.event) {
              seenEvents.current.add(res.event.id);
              fire([res.event]);
            }
            // fired:false → already fired elsewhere; it shows up on the next refresh.
          })
          .catch(() => fire([e])); // server unreachable: still alert here
      }
    },
    [fire, updateList, queueWrite],
  );

  /** Pulls the server's alert states and events (cloud mode, every refresh). */
  const refreshAlerts = useCallback(async () => {
    const startedAt = Date.now();
    const srv = await getServerAlerts();
    if (!srv.enabled) return;
    // Don't overwrite a change the user just made that the server hasn't seen yet.
    if (pendingWrites.current === 0 && startedAt > lastLocalChange.current) {
      updateList((l) => applyServerItems(l, srv.items));
    }
    fire(takeUnseen(srv.events, seenEvents.current));
    historyRef.current = srv.events;
    setHistoryState(srv.events);
    saveHistory(srv.events);
    setAlertSyncError(null);
  }, [fire, updateList]);

  const symbols = watchlist.map((w) => w.symbol);
  const pollKey = [...symbols].sort().join(",");

  // ---- cloud watchlist sync (only when the server has it enabled) ----
  // On load: an empty browser adopts the server's list; otherwise the browser
  // (single user) is the source of truth and is pushed to the server.
  const [cloud, setCloud] = useState<"off" | "syncing" | "synced" | "error">("off");
  const cloudReady = useRef(false);
  useEffect(() => {
    let cancelled = false;
    getServerWatchlist()
      .then((srv) => {
        if (cancelled || !srv.enabled) return;
        if (listRef.current.length === 0 && srv.items.length > 0) {
          updateList(() => srv.items.map((i): WatchItem => ({ symbol: i.symbol, name: i.name, side: "long", stop: null, target: null })));
        }
        cloudReady.current = true;
        setCloud("syncing");
      })
      .catch(() => !cancelled && setCloud("off"));
    return () => {
      cancelled = true;
    };
  }, [updateList]);

  // Cloud alerts start-up: upload this browser's alerts the first time, then mirror the server.
  useEffect(() => {
    let cancelled = false;
    registerServiceWorker()?.catch(() => undefined);
    getPushKey()
      .then((k) => !cancelled && setPushKey(k.enabled ? k.publicKey : null))
      .catch(() => undefined);
    (async () => {
      const srv = await getServerAlerts();
      if (cancelled || !srv.enabled) return;
      for (const e of srv.events) seenEvents.current.add(e.id); // old alerts: no toasts
      const local = toImportItems(listRef.current);
      if (srv.items.length === 0 && local.length > 0) await importServerAlerts(local);
      if (cancelled) return;
      cloudAlerts.current = true;
      await refreshAlerts();
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshAlerts]);

  const syncKey = symbols.join(",");
  useEffect(() => {
    if (!cloudReady.current || cloud === "off") return;
    const t = setTimeout(() => {
      setCloud("syncing");
      putServerWatchlist(listRef.current.map((w) => ({ symbol: w.symbol, name: w.name })))
        .then(() => setCloud("synced"))
        .catch(() => setCloud("error"));
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey, cloud === "off"]);

  usePolling(
    async () => {
      const syms = listRef.current.map((w) => w.symbol);
      if (syms.length === 0) return;
      try {
        const r = await fetchQuotes(syms, Math.min(REFRESH_MS, 10_000));
        const merged = new Map(quotesRef.current);
        for (const q of r.quotes) merged.set(q.symbol, q);
        quotesRef.current = merged;
        setQuotes(merged);
        setNotFound(new Set(r.notFound));
        if (r.asOf) setLastFreshAt(freshAtClientTime(r.asOf, r.serverTime, Date.now()));
        if (cloudAlerts.current) {
          await refreshAlerts().catch(() => setAlertSyncError("⚠ Couldn't reach cloud alerts; alerts shown here may be out of date."));
        }
        setError(
          r.upstream.ok
            ? null
            : `Data provider problem: ${r.upstream.error ?? "unknown"}.` +
                (r.upstream.retryInMs ? ` Retrying in ${Math.ceil(r.upstream.retryInMs / 1000)}s.` : ""),
        );
        evaluate(merged);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Unexpected error while refreshing quotes.");
      }
    },
    REFRESH_MS,
    pollKey,
    symbols.length > 0,
  );

  // Quotes served by the backup source while Yahoo is down (Alpaca: IEX exchange only).
  const onBackup = symbols.some((s) => {
    const src = quotes.get(s)?.source;
    return src !== undefined && src !== "yahoo";
  });

  const stale = symbols.length > 0 && isStale(lastFreshAt, now, REFRESH_MS) && (lastFreshAt !== null || error !== null);

  // ---- watchlist actions ----
  const addItems = (items: { symbol: string; name: string | null }[]) =>
    updateList((l) => [
      ...l,
      ...items
        .filter((i) => !l.some((w) => w.symbol === i.symbol))
        .map((i): WatchItem => ({ symbol: i.symbol, name: i.name, side: "long", stop: null, target: null })),
    ]);

  const move = (i: number, dir: -1 | 1) =>
    updateList((l) => {
      const j = i + dir;
      if (j < 0 || j >= l.length) return l;
      const next = [...l];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });

  const remove = (symbol: string) => updateList((l) => l.filter((w) => w.symbol !== symbol));

  const reportWrite = (p: Promise<unknown>) =>
    p.then(() => setAlertSyncError(null)).catch((e) =>
      setAlertSyncError(`⚠ ${e instanceof ApiError ? e.message : "Couldn't save the alert to the cloud"}. Phone alerts may not match this page.`),
    );

  const saveLevels = (symbol: string, side: Side, stop: number | null, target: number | null) => {
    // First alert setup is a user gesture: the right moment to ask for permission
    // (unless this device uses push, which has its own "turn on" button).
    if (!pushAvailable) void requestPermissionIfNeeded().then(setPerm);
    if (cloudAlerts.current) reportWrite(queueWrite(() => putServerAlert(symbol, side, stop, target)));
    updateList((l) =>
      l.map((w) =>
        w.symbol !== symbol
          ? w
          : {
              ...w,
              side,
              stop: stop === null ? null : { value: stop, state: "armed" },
              target: target === null ? null : { value: target, state: "armed" },
            },
      ),
    );
    evaluate(quotesRef.current); // fire right away if already breached
  };

  const setState = (symbol: string, kind: LevelKind, state: "armed" | "disarmed") => {
    updateList((l) => l.map((w) => (w.symbol === symbol ? setLevelState(w, kind, state) : w)));
    if (cloudAlerts.current) reportWrite(queueWrite(() => setServerAlertState(symbol, kind, state)));
    if (state === "armed") evaluate(quotesRef.current);
  };

  const toggleSound = (on: boolean) => {
    soundRef.current = on;
    setSoundState(on);
    saveSound(on);
  };

  const hasAlerts = watchlist.some((w) => w.stop || w.target);
  // This device can use push (or is an iPhone that must add the app to the Home Screen first).
  const pushAvailable = pushKey !== null && pushSupport() !== "unsupported";
  const onPushChange = useCallback((on: boolean) => {
    pushOn.current = on;
  }, []);

  return (
    <>
      <a href="#watchlist" className="skip">Skip to watchlist</a>
      <header>
        <div>
          <h1>Market Watch</h1>
          <p className="tagline">
            Near real-time quotes from Yahoo Finance (unofficial). Data may be delayed. Not investment advice.
          </p>
        </div>
        <div className="status" role="status" aria-live="polite">
          {account && (
            <div className="small muted account">
              {account.email}
              {account.isAdmin && (
                <>
                  {" · "}
                  <a href="/admin" aria-label={requestsLabel(account.pendingRequests ?? 0)}>
                    Access requests
                    {(account.pendingRequests ?? 0) > 0 && <span className="count-badge" aria-hidden="true">{account.pendingRequests}</span>}
                  </a>
                </>
              )}
              {" · "}
              <button type="button" className="link" onClick={() => void signOutHere()}>Sign out</button>
            </div>
          )}
          {symbols.length === 0 ? null : stale ? (
            <span className="pill stale">⚠ Data stale{lastFreshAt ? ` · last good update ${formatTime(new Date(lastFreshAt).toISOString())}` : ""}</span>
          ) : lastFreshAt ? (
            <span className="pill live">● Live · updated {formatTime(new Date(lastFreshAt).toISOString())}</span>
          ) : (
            <span className="pill">Loading…</span>
          )}
          {onBackup && (
            <div className="small backup-note">
              ⚠ Yahoo Finance isn't responding — showing backup prices from Alpaca (IEX exchange only; may differ
              slightly, volume is up to 15 min old)
            </div>
          )}
          <div className="muted small">Refreshes every {Math.round(REFRESH_MS / 1000)}s while this tab is visible</div>
          {cloud !== "off" && (
            <div className={`small ${cloud === "error" ? "down" : "muted"}`}>
              {cloud === "error"
                ? "⚠ Cloud watchlist sync failed — minute recording may use an old list"
                : cloud === "synced"
                  ? "☁ Watchlist synced · recorded every minute during market hours"
                  : "☁ Syncing watchlist…"}
            </div>
          )}
        </div>
      </header>

      <main>
        {error && <div className="banner error" role="alert">{error}</div>}
        {alertSyncError && <div className="banner warn" role="status">{alertSyncError}</div>}
        {pushKey && <PushSettings publicKey={pushKey} onSubscribedChange={onPushChange} />}
        {hasAlerts && !pushAvailable && perm === "denied" && (
          <div className="banner warn">
            Browser notifications are blocked, so alerts will only show inside this page{sound ? " with a sound" : ""}.
            Allow notifications for this site in your browser settings to get system alerts.
          </div>
        )}
        {hasAlerts && !pushAvailable && perm === "unsupported" && (
          <div className="banner warn">This browser doesn't support notifications; alerts will show inside this page only.</div>
        )}
        {hasAlerts && !pushAvailable && perm === "default" && (
          <div className="banner info">
            Browser notifications are off.{" "}
            <button type="button" className="link" onClick={() => void requestPermissionIfNeeded().then(setPerm)}>Enable notifications</button>
          </div>
        )}

        <AddSymbols existing={symbols} onAdd={addItems} />

        <section id="watchlist" aria-labelledby="wl-h">
          <div className="section-head">
            <h2 id="wl-h">Watchlist</h2>
            <label className="small">
              <input type="checkbox" checked={sound} onChange={(e) => toggleSound(e.target.checked)} /> Sound when notifications are unavailable
            </label>
          </div>
          {watchlist.length === 0 ? (
            <p className="muted">Your watchlist is empty. Add a ticker above to get started.</p>
          ) : (
            <div className="table-wrap">
              <table className="quotes">
                <thead>
                  <tr>
                    <th scope="col">Symbol</th>
                    <th scope="col" className="num">Last</th>
                    <th scope="col" className="num">Change</th>
                    <th scope="col" className="num">% Change</th>
                    <th scope="col" className="num">Day high / low</th>
                    <th scope="col" className="num">Volume</th>
                    <th scope="col">Market</th>
                    <th scope="col">Last trade</th>
                    <th scope="col">Alerts</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {watchlist.map((item, i) => (
                    <QuoteRow
                      key={item.symbol}
                      item={item}
                      quote={quotes.get(item.symbol)}
                      status={quotes.has(item.symbol) ? "ok" : notFound.has(item.symbol) ? "notFound" : "pending"}
                      index={i}
                      count={watchlist.length}
                      onMove={(d) => move(i, d)}
                      onRemove={() => remove(item.symbol)}
                      onSaveLevels={(side, s, t) => saveLevels(item.symbol, side, s, t)}
                      onSetState={(k, st) => setState(item.symbol, k, st)}
                      chartOpen={chartSymbol === item.symbol}
                      onToggleChart={() => setChartSymbol((c) => (c === item.symbol ? null : item.symbol))}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {chartItem && (
          <HistoryPanel
            key={chartItem.symbol}
            symbol={chartItem.symbol}
            name={quotes.get(chartItem.symbol)?.name ?? chartItem.name ?? null}
            onClose={() => setChartSymbol(null)}
          />
        )}

        <AlertHistory
          events={history}
          onClear={() => {
            if (cloudAlerts.current) reportWrite(queueWrite(clearServerEvents));
            historyRef.current = [];
            setHistoryState([]);
            saveHistory([]);
          }}
        />
      </main>

      <footer className="muted small">
        Market data is provided by Yahoo Finance through an unofficial interface, with Alpaca (IEX exchange) as an
        automatic backup when Yahoo is unavailable and the server has Alpaca keys. It may be delayed, incomplete or
        unavailable, and is for information only. Market Watch does not place trades and nothing here is investment
        advice.{" "}
        {pushKey
          ? "Alerts are also checked by the server once a minute during regular market hours and sent to devices with alerts turned on."
          : "Alerts only work while this page is open."}
      </footer>

      <Toasts events={toasts} onDismiss={(id) => setToasts((t) => t.filter((e) => e.id !== id))} />
    </>
  );
}
