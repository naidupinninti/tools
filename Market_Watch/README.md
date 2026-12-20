# Market Watch

A near real-time stock watchlist with stop/target price alerts. It shows live
quotes for your tickers, and when a price crosses a stop or target you set,
you get an in-app alert plus a browser notification.

> **Not investment advice.** Market Watch only displays data and raises
> alerts. It does not place trades or connect to any brokerage.

## Architecture

- **Frontend** (React + TypeScript + Vite): manages the watchlist, polls the backend, evaluates alerts, and shows toasts and browser notifications. All state is kept in `localStorage`.
- **Backend** (Node + Express + TypeScript): the only component that talks to the market-data provider, because browsers can't call Yahoo directly (CORS).
- **`MarketDataProvider` interface** (`getQuote(symbols[])`, `validateSymbol(symbol)`): Yahoo is the default adapter. To use another provider (Polygon, Finnhub, Alpaca…), write a new adapter; the frontend doesn't change.
- **`QuoteService`**: batches every symbol into **one** upstream request per refresh, caches quotes for `CACHE_TTL_MS`, backs off exponentially after 429/5xx/network errors, and keeps serving the last known data while it waits.
- **Staleness**: the server reports how old its data is. The UI shows **Data stale** once the last good update is older than 2× the refresh interval.
- **Alerts**: evaluated in the browser by a pure function. Each level fires once and then stays *triggered* until you re-arm it, so the same crossing can never notify twice.

```mermaid
flowchart LR
  subgraph Browser
    UI[React UI<br/>watchlist · levels · history]
    Poll[usePolling<br/>every 15s, paused when hidden]
    Trig[triggers.ts<br/>armed → triggered]
    Notif[Toast + Notification API<br/>sound fallback]
    LS[(localStorage)]
    UI --> Poll
    Poll -->|quotes| Trig --> Notif
    UI <--> LS
    Trig --> LS
  end
  subgraph Server[Node / Express]
    API["/api/quotes · /api/validate"]
    QS[QuoteService<br/>batch · cache · backoff]
    IF{{MarketDataProvider}}
    Y[YahooProvider<br/>yahoo-finance2]
    API --> QS --> IF --> Y
  end
  Poll -->|GET /api/quotes| API
  UI -->|GET /api/validate| API
  Y -->|1 batched request| Yahoo[(Yahoo Finance<br/>unofficial)]
```

## Project layout

```
Market_Watch/
├── .env.example          # all settings, documented
├── Dockerfile            # single container: API + built frontend
├── package.json          # npm workspaces; root scripts (dev/build/start/test)
├── tsconfig.base.json
├── vitest.config.ts      # one test runner for server + web
├── server/
│   ├── src/
│   │   ├── index.ts              # entry: loads .env, picks provider, starts Express
│   │   ├── app.ts                # routes: /health, /api/quotes, /api/validate (+ static files in prod)
│   │   ├── config.ts             # env var parsing
│   │   ├── quoteService.ts       # batching, cache, backoff, validation
│   │   ├── symbols.ts            # symbol parsing & format rules
│   │   └── providers/
│   │       ├── types.ts          # MarketDataProvider interface, Quote, ProviderError
│   │       └── yahoo.ts          # Yahoo adapter (all Yahoo assumptions live here)
│   └── test/                     # adapter, service, symbols, HTTP API tests
└── web/
    ├── index.html
    ├── vite.config.ts            # dev proxy /api → backend
    ├── src/
    │   ├── App.tsx               # state, polling, alert evaluation, notifications
    │   ├── components/           # AddSymbols, QuoteRow, LevelsEditor, Toasts, AlertHistory
    │   ├── hooks/usePolling.ts   # interval + Page Visibility + online handling
    │   └── lib/                  # triggers, levels, staleness, storage, notify, api, format
    └── test/                     # trigger logic, level validation, staleness, history
```

## Setup

Requires **Node.js 22+**.

```bash
cd Market_Watch
cp .env.example .env      # optional; defaults work without it
npm install
```

## Running

| Purpose | Command | URL |
|---|---|---|
| Development (hot reload) | `npm run dev` | http://localhost:5173 (API on :8787, proxied) |
| Production build | `npm run build` | |
| Production run | `npm start` (after `build`) | http://localhost:8787 |
| Tests (all) | `npm test` | |
| Type-check | `npm run typecheck` | |
| Docker | `docker build -t market-watch . && docker run -p 8787:8787 market-watch` | http://localhost:8787 |

## Environment variables

| Variable | Default | Used by | Meaning |
|---|---|---|---|
| `PORT` | `8787` | server | API port (also serves the built UI in production) |
| `CACHE_TTL_MS` | `10000` | server | How long a quote is reused before asking Yahoo again. Keep ≤ the refresh interval. |
| `BACKOFF_BASE_MS` | `2000` | server | First retry delay after a 429/5xx/network error; doubles each failure |
| `BACKOFF_MAX_MS` | `60000` | server | Maximum retry delay |
| `MAX_SYMBOLS` | `50` | server | Maximum symbols per request |
| `MARKET_DATA_PROVIDER` | `yahoo` | server | Which adapter to use |
| `VITE_REFRESH_INTERVAL_MS` | `15000` | web (build time) | Polling interval while the tab is visible |

No secrets are needed for Yahoo. Keys for any future provider go in `.env`
(which is git-ignored), never in code.

## Using it

1. Type one or more tickers (`AAPL, MSFT TSLA`) and press **Add**. Valid tickers are added; each invalid or duplicate one gets its own inline error.
2. Reorder rows with **↑ / ↓** and remove them with **✕**. Every control works from the keyboard.
3. Click **Alerts** on a row to pick **Long** or **Short** and enter a stop and/or target:
   - **Long:** stop fires at price ≤ stop, target at price ≥ target.
   - **Short:** stop fires at price ≥ stop, target at price ≤ target.
   - A contradictory setup is rejected (e.g. a long stop at or above the target). A level that's already breached only produces a warning and fires on the next check.
4. The first time you save an alert, the browser asks for notification permission. When a level fires you get a toast and a system notification. If notifications are blocked, you get the toast plus an optional beep.
5. A fired level shows **✔ Triggered** and won't fire again until you click **Re-arm**. **Disarm** pauses a level.
6. **Alert history** keeps the last 50 events.

Price direction is shown by ▲/▼ arrows and +/− signs as well as color, and
screen readers announce it too.

## Tests

`npm test` runs 72 tests covering:

- **Trigger logic** (`web/test/triggers.test.ts`): long/short, stop/target, both sides of each boundary including exact equality, firing only once across repeated polls, disarm/re-arm.
- **Level validation** (`web/test/levels.test.ts`): ordering errors vs. breach warnings.
- **Symbol validation** (`server/test/symbols.test.ts`, `server/test/quoteService.test.ts`, `server/test/api.test.ts`): format rules, unknown symbols, provider down → "couldn't validate" instead of "invalid", and the AAPL + MSFT + invalid scenario over HTTP.
- **Yahoo adapter with mocked responses** (`server/test/yahooAdapter.test.ts`): field mapping, extended-hours prices, missing fields, delisted/no-price symbols, market-state mapping, 429/5xx/network error classification.
- **Caching and backoff** (`server/test/quoteService.test.ts`): one batched call, TTL, concurrent request collapsing, exponential backoff with a cap, stale data served during outages, recovery.

## Known limitations

- **Unofficial data source.** Yahoo Finance has no official public API. `yahoo-finance2` uses undocumented endpoints that can change or break without notice.
- **Delays.** Quotes are *near* real-time at best. Many exchanges are delayed (often 15 minutes; shown per row as "delayed 15m"), and our cache adds up to `CACHE_TTL_MS`. Don't rely on this for time-critical decisions.
- **Rate limits.** Yahoo throttles heavy use (HTTP 429). The server batches symbols, caches results and backs off, but many tabs or users behind one IP can still be throttled. When that happens the UI shows a banner and the stale indicator.
- **Terms of service.** Automated access to Yahoo Finance may conflict with Yahoo's terms. This project is for personal, non-commercial use. For anything else, use a licensed provider through a new `MarketDataProvider` adapter.
- **Alerts only run while the tab is open.** Evaluation happens in the browser. If the page is closed, nothing is monitored. While the tab is hidden, polling pauses, so alerts can't fire until you return. On return the app refreshes immediately and fires for any level breached at that moment, but it can't detect a price that crossed and came back while it was paused.
- **Polling, not streaming.** A price that moves through a level and back within one refresh interval is missed.
- **Extended hours.** Alerts use the most recent trade, including pre-/post-market. That price can sit outside the regular-session day high/low shown in the row.
- **Single user, one browser.** Data lives in this browser's `localStorage`. It doesn't sync across devices and is lost if site data is cleared.
- **Delisted symbols** look the same as unknown symbols to Yahoo, so both are reported as "not found (invalid or delisted)".

## Assumptions made for unresolved placeholders

| Placeholder | Choice |
|---|---|
| `REFRESH_INTERVAL` | 15 s (`VITE_REFRESH_INTERVAL_MS`) |
| `CACHE_TTL` | 10 s (`CACHE_TTL_MS`) |
| Position side | LONG **and** SHORT, chosen per ticker |
| After firing | FIRE_ONCE_THEN_DISARM, with a manual **Re-arm** button. Stop and target are tracked independently. |
| Yahoo library | `yahoo-finance2` (Node) v4.0.6 |
| Users | SINGLE_USER_LOCAL, no authentication |
| Persistence | `localStorage` (watchlist, levels, alert history, sound setting) |
| Frontend / backend | React 19 + TypeScript + Vite / Node 22+ + Express 5 + TypeScript |
| Hosting | localhost, plus a Dockerfile (single container) |
| Alert evaluation | CLIENT_SIDE |

Other decisions:

- **Which price triggers alerts:** the most recent trade across the regular, pre- and post-market sessions. Change and % change are computed from that price against the previous close.
- **Market state mapping:** Yahoo `REGULAR` → open, `PRE`/`PREPRE` → pre-market, `POST`/`POSTPOST` → post-market, `CLOSED` → closed, anything else → unknown.
- **Invalid vs. unavailable:** a symbol is reported invalid only when Yahoo answers without it. If Yahoo can't be reached, the app says it couldn't validate and asks you to retry.
- **Staleness clock:** the server reports its data age, so a clock difference between server and browser doesn't cause false stale warnings.
- **Yahoo response shape:** verified against the yahoo-finance2 v4.0.6 type definitions and a live call on 2026-12-20. Every field except `symbol` is treated as optional, and schema validation is turned off so a new Yahoo field doesn't break requests. All of this is in `server/src/providers/yahoo.ts`.
- **Notification permission:** requested on the first **Save alerts** click (a user gesture), never on page load.
- **Toasts:** stay until dismissed (up to 5 at once) so an alert isn't missed while you're away from the screen.
