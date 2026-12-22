# Architecture

For developers. How Market Watch is put together, what each part owns, and how
data moves between them. The reasoning behind the behaviour is in
[How it works](how-it-works.md).

## Overview

Market Watch is one TypeScript project with two parts (npm workspaces):

- **`web/`**: a React single-page app. It owns the watchlist, the alert levels,
  alert evaluation and notifications. Its state is kept in the browser's
  `localStorage`.
- **`server/`**: an Express API. It is the **only** part that talks to market-data
  providers (browsers can't call Yahoo because of CORS), and in the cloud it also
  records prices to BigQuery and serves the history chart.

In production a single container runs the server, which also serves the built
web app, so the browser and the API share one origin.

```mermaid
flowchart LR
  subgraph Browser["Browser (web/)"]
    UI[App.tsx<br/>watchlist · levels · rows]
    Poll[usePolling<br/>every 15 s, paused when hidden]
    Trig[triggers.ts<br/>armed → triggered]
    Notif[Toasts · Notification API · beep]
    Hist[HistoryPanel<br/>SVG chart]
    LS[(localStorage)]
    UI --> Poll --> Trig --> Notif
    UI <--> LS
    UI --> Hist
  end

  subgraph Server["Server (server/)"]
    API[app.ts<br/>REST routes]
    QS[QuoteService<br/>batch · cache · backoff]
    HS[HistoryService<br/>BigQuery or online]
    REC[recorder.ts<br/>1 write per minute]
    FO{{FailoverProvider}}
    YP[YahooProvider]
    AP[AlpacaProvider]
    API --> QS --> FO
    API --> HS --> FO
    API --> REC --> FO
    FO --> YP
    FO -.->|on outage| AP
  end

  Poll -->|GET /api/quotes| API
  UI -->|GET /api/validate| API
  UI -->|GET/PUT /api/watchlist| API
  Hist -->|GET /api/history| API
  YP --> Yahoo[(Yahoo Finance<br/>unofficial, via yahoo-finance2)]
  AP --> Alpaca[(Alpaca Market Data<br/>official REST)]
  REC --> BQ[(BigQuery)]
  HS --> BQ
  API --> BQ
```

## The provider interface

Everything provider-specific sits behind `MarketDataProvider`
([server/src/providers/types.ts](../server/src/providers/types.ts)):

| Method | Purpose |
|---|---|
| `getQuote(symbols[])` | Quotes for many symbols in **one** upstream request. Unknown symbols are simply missing from the result. |
| `getQuoteBatch(symbols[])` *(optional)* | Same, but also lists symbols the provider **can't** quote (e.g. an index on a US-stocks-only source), so they aren't mistaken for invalid ones. |
| `validateSymbol(symbol)` | Does this symbol exist? |
| `getHistory(symbol, {from, to, interval})` *(optional)* | Regular-session OHLC bars for the chart. |

Errors are thrown as `ProviderError(message, retryable, status)`. `retryable`
(429, 5xx, network) drives backoff and failover; `status: 404` means "unknown
symbol".

| Implementation | File | Notes |
|---|---|---|
| `YahooProvider` | [providers/yahoo.ts](../server/src/providers/yahoo.ts) | Default. Uses the community `yahoo-finance2` library against Yahoo's undocumented endpoints. All assumptions about Yahoo's responses are documented at the top of the file. |
| `AlpacaProvider` | [providers/alpaca.ts](../server/src/providers/alpaca.ts) | Backup. Alpaca's official REST API on the free plan (IEX real-time; full-market data ≥ 15 min old). US stocks and ETFs only. |
| `FailoverProvider` | [providers/failover.ts](../server/src/providers/failover.ts) | Wraps a primary and a backup and is itself a `MarketDataProvider`, so nothing else knows failover exists. |

Which providers are used is decided once at startup in
[server/src/index.ts](../server/src/index.ts): `MARKET_DATA_PROVIDER` picks the
primary (default `yahoo`); if both Alpaca keys are set (and `BACKUP_PROVIDER` isn't
`off`), the primary is wrapped in a `FailoverProvider` with Alpaca as the backup.

## Server components

| Component | File | Responsibility |
|---|---|---|
| Entry point | [index.ts](../server/src/index.ts) | Loads `.env`, builds providers, BigQuery stores (if enabled), recorder, services; starts Express. |
| Config | [config.ts](../server/src/config.ts) | Parses and validates environment variables. |
| Routes | [app.ts](../server/src/app.ts) | HTTP API (below) and static files. |
| Quote service | [quoteService.ts](../server/src/quoteService.ts) | Batching, per-symbol cache, exponential backoff, single in-flight refresh, validation via quotes. |
| Symbols | [symbols.ts](../server/src/symbols.ts) | Parsing and format rules (`/^[A-Z0-9^][A-Z0-9.\-=^]{0,14}$/`). |
| Recorder | [recorder.ts](../server/src/recorder.ts) | One recording pass, plus a guard so each minute is written at most once. |
| History | [history/historyService.ts](../server/src/history/historyService.ts), [history/market.ts](../server/src/history/market.ts) | Range windows in New York time; BigQuery-or-online decision; caching; chart payload. |
| Storage | [storage/types.ts](../server/src/storage/types.ts), [storage/bigquery.ts](../server/src/storage/bigquery.ts) | `WatchlistStore`, `TickStore`, `HistoryStore` interfaces and their BigQuery implementation. |
| GCP wiring | [gcp.ts](../server/src/gcp.ts) | Builds the BigQuery stores from `GCP_PROJECT`, `BQ_DATASET`, `BQ_LOCATION`. |

### HTTP API

| Route | Used by | Returns |
|---|---|---|
| `GET /health` | Checks | `{ ok, provider }` |
| `GET /api/quotes?symbols=AAPL,MSFT` | Polling | `{ provider, serverTime, quotes[], notFound[], unavailable[], asOf, upstream: { ok, error, retryInMs } }`. 503 only when there's nothing at all to show. Each quote carries `source` (`yahoo`/`alpaca`) when a backup is configured. |
| `GET /api/validate?symbols=…` | Add tickers | `{ results: [{ symbol, valid, name?, reason? }] }`; 503 if the provider can't be reached (never "invalid" in that case). |
| `GET /api/history?symbol=AAPL&range=5D` | Chart | Points, change, stats, source; 400 bad input, 404 no history, 503 upstream failure. |
| `GET /api/watchlist` | Cloud sync | `{ enabled, items }` (`enabled: false` locally). |
| `PUT /api/watchlist` | Cloud sync | Replaces the cloud watchlist; body `{ items: [{ symbol, name }] }`. |
| `GET /api/alerts` | Cloud alerts | `{ enabled, items, events }` (`enabled: false` without BigQuery). |
| `PUT /api/alerts/:symbol` | Save alerts | Body `{ side, stop, target }` (numbers or null); arms the given levels, both null removes. |
| `POST /api/alerts/:symbol/state` | Disarm / Re-arm | Body `{ kind, state: armed\|disarmed }`; 404 if that level isn't set. |
| `POST /api/alerts/import` | First cloud load | Body `{ items }`; uploads a browser's alerts only when the server has none. |
| `POST /api/alerts/fire` | Browser evaluation | Body `{ symbol, kind, level, price }`; `{ fired, event? }`, `fired: false` if already fired or not crossed. |
| `DELETE /api/alerts/events` | History **Clear** | Empties the alert history. |
| `GET /api/push/key` | Push setup | `{ enabled, publicKey }` (VAPID public key). |
| `POST /api/push/subscribe` · `unsubscribe` · `status` · `test` | Alerts on this device | Body `{ subscription }` or `{ endpoint }`; `test` sends one notification to that device only. |
| `POST /internal/record` | Cloud Scheduler | Records one minute and checks alerts; returns the recorder's status (with `alertsFired`). Only present when `RECORDER_ENABLED=1`. |

All `/api` responses are `Cache-Control: no-store`. Unknown `/api/*` paths return
JSON 404; everything else falls back to the web app's `index.html`.

## Web components

| Component | File | Responsibility |
|---|---|---|
| App shell | [App.tsx](../web/src/App.tsx) | State (watchlist, quotes, toasts, history), polling, alert evaluation and firing, cloud sync, header status, backup banner. |
| Polling | [hooks/usePolling.ts](../web/src/hooks/usePolling.ts) | Interval polling with Page Visibility pause/resume and `online` wake-up. |
| Alert rules | [lib/triggers.ts](../web/src/lib/triggers.ts), [lib/levels.ts](../web/src/lib/levels.ts) | Pure functions: when a level is hit; save-time validation. |
| Staleness | [lib/staleness.ts](../web/src/lib/staleness.ts) | Data age in the client's clock; stale after 2× refresh. |
| Notifications | [lib/notify.ts](../web/src/lib/notify.ts) | Permission, OS notification, beep fallback. |
| Persistence | [lib/storage.ts](../web/src/lib/storage.ts) | Versioned `localStorage` keys (`marketWatch.v1.*`). |
| Chart maths | [lib/history.ts](../web/src/lib/history.ts) | Scales, axes, gaps, nearest point. |
| UI pieces | [components/](../web/src/components/) | `AddSymbols`, `QuoteRow`, `LevelsEditor`, `Toasts`, `AlertHistory`, `HistoryPanel`. |

## Cloud deployment

```mermaid
flowchart LR
  B[Browser] -->|Sign in with Google<br/>session cookie| S[Cloud Run service market-watch<br/>web app + API · max 1 instance · public URL]
  SCH[Cloud Scheduler<br/>every minute, Mon–Fri 09:00–15:59 ET] -->|POST /internal/record<br/>OIDC token, checked by the app| S
  SM[Secret Manager<br/>Alpaca, VAPID, session key, SMTP] -.->|env vars at start| S
  S -->|access requests, decisions| G[Gmail SMTP]
  S --> Y[(Yahoo Finance)]
  S -.->|outage| A[(Alpaca)]
  S -->|MERGE 1 row per ticker per minute| T[(BigQuery<br/>market_watch.price_ticks)]
  S <-->|per-user watchlist, alerts, devices; users| W[(BigQuery<br/>market_watch.*)]
```

| Resource | Name | Notes |
|---|---|---|
| Project / region | `market-watch-fr299` / `us-central1` | Everything lives here. |
| Cloud Run service | `market-watch` | Runs as `market-watch-runner@…`; `--max-instances 1` (needed for the one-write-per-minute guard); scales to zero. Env: `WATCHLIST_STORE=bigquery`, `RECORDER_ENABLED=1`, `GCP_PROJECT`, `BQ_DATASET`, `BQ_LOCATION`, `AUTH_MODE=google`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, `SMTP_USERNAME`, `SCHEDULER_AUDIENCE`, `SCHEDULER_SA_EMAIL`, `PUBLIC_BASE_URL`, plus the secrets. |
| Access | In-app Google sign-in | Public URL (`--allow-unauthenticated`, IAP off). The app verifies the Google ID token, keeps a signed HTTP-only session cookie, and lets in only admins (`ADMIN_EMAILS`) and approved users. See [How it works §7](how-it-works.md#7-security-model). |
| Cloud Scheduler job | `market-watch-every-minute` | `* 9-15 * * 1-5`, America/New_York. Runs as `market-watch-scheduler@…`, with an OIDC token whose audience is the **service URL**; the app checks the token and the service account. |
| BigQuery dataset | `market_watch` | `price_ticks` (day-partitioned on `minute_ts`, clustered by `symbol`, kept forever), view `price_ticks_clean` (one row per symbol and minute), `watchlist`. |
| Secret Manager | `alpaca-api-key-id`, `alpaca-api-secret-key`, `vapid-*`, `market-watch-session-secret`, `market-watch-smtp-password` | Read by the runner service account only. |
| Artifact Registry | `market-watch` | Container images built by Cloud Build. |
| Budget | "Market Watch budget" | $5/month alert on the billing account (alerts only, doesn't stop spending). |

Infrastructure is scripted in [infra/](../infra/): `setup.sh` (one-time,
idempotent), `deploy.sh` (build + deploy + scheduler) and `teardown.sh`. Schemas
are in [infra/schema/](../infra/schema/).

### BigQuery tables

`price_ticks`: one row per ticker per minute of the regular session.

| Column | Type | Notes |
|---|---|---|
| `symbol`, `minute_ts` | STRING, TIMESTAMP | Unique together; `minute_ts` is the start of the UTC minute. |
| `price` | FLOAT64 | Last trade at snapshot time. |
| `change`, `change_pct` | FLOAT64 | vs previous close. |
| `day_high`, `day_low`, `volume` | FLOAT64, FLOAT64, INT64 | |
| `market_state` | STRING | Always `open` for recorded rows. |
| `price_time` | TIMESTAMP | Provider's timestamp of the trade. |
| `currency` | STRING | |
| `source` | STRING | `yahoo` or `alpaca`; null for rows before 2026-12-22. |
| `recorded_at` | TIMESTAMP | Write time. |

**Per-user tables.** `watchlist`, `alerts`, `alert_events` and
`push_subscriptions` have a `user_id` column: the owner's lower-case Google
account. Every read and write is filtered by it; rows without one (from before
accounts, until `setup.sh` assigns them with `OWNER_EMAIL`) are ignored.

`users`: one row per person who asked for access: `email`, `name`, `reason`,
`status` (`pending`, `approved`, `rejected`, `revoked`), `requested_at`,
`decided_at`, `decided_by`. Admins (`ADMIN_EMAILS`) need no row.

`watchlist`: `user_id`, `symbol`, `name`, `position`, `updated_at`; a user's list
is replaced as a whole on every `PUT /api/watchlist`. The recorder records the
union of every approved user's tickers (at most `MAX_RECORDED_SYMBOLS`).

`alerts`: one row per user and ticker with alerts: `symbol`, `side`, `stop_level`,
`stop_state`, `target_level`, `target_state`, `updated_at`. Rows for tickers
removed from the watchlist are deleted.

`alert_events`: alert history: `id`, `symbol`, `side`, `kind`, `level`, `price`,
`at`, `origin` (`browser` or `server`). The newest 50 are shown; **Clear**
deletes all. `at` is a reserved word in BigQuery SQL: quote it as `` `at` ``.

`push_subscriptions`: one row per device with alerts on: `endpoint` (the push
service URL, e.g. `*.push.apple.com`), `p256dh`, `auth`, `user_agent`,
`created_at`.

**Secret Manager** also holds `vapid-public-key` and `vapid-private-key`
(created by `setup.sh`); `deploy.sh` passes them as `VAPID_PUBLIC_KEY` and
`VAPID_PRIVATE_KEY` and sets `VAPID_SUBJECT` to the service URL.

## Request lifecycle: one refresh

```mermaid
sequenceDiagram
  participant B as Browser (usePolling)
  participant A as app.ts
  participant Q as QuoteService
  participant F as FailoverProvider
  participant Y as Yahoo
  participant L as Alpaca
  B->>A: GET /api/quotes?symbols=AAPL,MSFT
  A->>Q: getQuotes([AAPL, MSFT])
  alt all cached < 10 s, or in backoff
    Q-->>A: cached quotes (+ asOf, upstream status)
  else needs refresh
    Q->>F: getQuoteBatch(stale symbols)
    F->>Y: quote([...]) — one request
    alt Yahoo OK
      Y-->>F: quotes
    else 429 / 5xx / network
      F->>L: snapshots?symbols=… — one request
      L-->>F: quotes (source = alpaca)
    end
    F-->>Q: quotes + unavailable
    Q-->>A: merged result
  end
  A-->>B: quotes, notFound, unavailable, asOf, serverTime, upstream
  B->>B: update rows → staleness → evaluate alerts → notify
```
