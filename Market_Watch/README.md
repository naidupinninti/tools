# Market Watch

A near real-time stock watchlist with stop/target price alerts. It shows live
quotes for your tickers, and when a price crosses a stop or target you set,
you get an in-app alert plus a browser notification.

> **Not investment advice.** Market Watch only displays data and raises
> alerts. It does not place trades or connect to any brokerage.

**Documentation:** [docs/](docs/README.md) has the
[user guide](docs/user-guide.md), [architecture](docs/architecture.md),
[how it works](docs/how-it-works.md), the [developer guide](docs/developer-guide.md)
(including a debugging runbook) and the
[limitations, assumptions and disclaimers](docs/limitations.md). This README is
the quick start.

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
├── infra/                # GCP: setup.sh, deploy.sh, teardown.sh, BigQuery schemas
├── package.json          # npm workspaces; root scripts (dev/build/start/test)
├── tsconfig.base.json
├── vitest.config.ts      # one test runner for server + web
├── server/
│   ├── src/
│   │   ├── index.ts              # entry: loads .env, picks provider, starts Express
│   │   ├── app.ts                # routes: /health, /api/quotes, /api/validate, /api/history, /api/watchlist (+ static files)
│   │   ├── config.ts             # env var parsing
│   │   ├── quoteService.ts       # batching, cache, backoff, validation
│   │   ├── symbols.ts            # symbol parsing & format rules
│   │   ├── recorder.ts           # 1-tick-per-minute recorder (+ guard)
│   │   ├── recorder-main.ts      # run one recording pass manually
│   │   ├── gcp.ts                # BigQuery wiring from env vars
│   │   ├── auth/                 # Google sign-in, session cookie, user list + approvals, access gate
│   │   ├── mail/                 # access-request and decision emails (Gmail SMTP)
│   │   ├── history/              # market.ts (NY time, range windows), historyService.ts (BigQuery or online)
│   │   ├── storage/              # WatchlistStore / TickStore / HistoryStore + BigQuery implementation
│   │   └── providers/
│   │       ├── types.ts          # MarketDataProvider interface, Quote, ProviderError
│   │       ├── yahoo.ts          # Yahoo adapter (all Yahoo assumptions live here)
│   │       ├── alpaca.ts         # Alpaca adapter, the backup source (all Alpaca assumptions live here)
│   │       └── failover.ts       # Yahoo first, Alpaca when Yahoo fails
│   └── test/                     # adapter, service, symbols, HTTP API tests
└── web/
    ├── index.html
    ├── vite.config.ts            # dev proxy /api → backend
    ├── src/
    │   ├── Root.tsx              # sign-in / request access / admin page / app
    │   ├── App.tsx               # state, polling, alert evaluation, notifications
    │   ├── components/           # AddSymbols, QuoteRow, LevelsEditor, Toasts, AlertHistory, HistoryPanel, AccessGate, AdminPage
    │   ├── hooks/usePolling.ts   # interval + Page Visibility + online handling
    │   └── lib/                  # triggers, levels, staleness, storage, notify, api, format, history (chart math)
    └── test/                     # trigger logic, level validation, staleness, chart math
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
| `MARKET_DATA_PROVIDER` | `yahoo` | server | Primary adapter: `yahoo` or `alpaca` |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | — | server | Alpaca keys. When both are set, Alpaca is the automatic backup. **Secret: `.env` or Secret Manager only.** |
| `BACKUP_PROVIDER` | `alpaca` if keys are set | server | `off` disables the backup |
| `ALPACA_DATA_URL`, `ALPACA_TRADING_URL` | `https://data.alpaca.markets`, `https://paper-api.alpaca.markets` | server | Alpaca hosts. Live-trading keys need `ALPACA_TRADING_URL=https://api.alpaca.markets`. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | — | server | Web Push for alerts with the app closed (cloud only). Keys come from Secret Manager (`setup.sh` creates them); `deploy.sh` sets the subject to the service URL. **Secret.** |
| `VITE_REFRESH_INTERVAL_MS` | `15000` | web (build time) | Polling interval while the tab is visible |
| `AUTH_MODE` | off | server | `google`: Google sign-in with admin approval (the cloud deployment). Otherwise there are no accounts and everyone is `LOCAL_USER_EMAIL`. |
| `LOCAL_USER_EMAIL` | `local` | server | Without accounts: whose data the local run uses (set it to your Gmail address to see your cloud data from a local run against BigQuery) |
| `GOOGLE_CLIENT_ID` | — | server | OAuth web client for "Sign in with Google" (`AUTH_MODE=google`) |
| `SESSION_SECRET` | — | server | Signs the sign-in cookie, 32+ characters. **Secret** (Secret Manager in the cloud). |
| `ADMIN_EMAILS` | — | server | Comma-separated Google accounts that are always allowed, approve requests and get the request emails |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | — | server | Gmail address and its App Password for the emails. Without them, emails are skipped. **The password is a secret.** |
| `SMTP_HOST`, `SMTP_PORT` | `smtp.gmail.com`, `587` | server | Mail server |
| `PUBLIC_BASE_URL` | request's address | server | Base of the links in emails (`deploy.sh` sets the service URL) |
| `SCHEDULER_AUDIENCE`, `SCHEDULER_SA_EMAIL` | — | server | With sign-in on, `/internal/record` accepts only a Google token for this audience from this service account; without them it refuses every call |
| `MAX_RECORDED_SYMBOLS` | `200` | server | Most tickers the minute recorder captures (all users' watchlists combined) |

No secrets are needed for Yahoo. The Alpaca keys go in `.env` (which is
git-ignored), never in code.

## Backup data source (Alpaca)

Yahoo stays the main source. When it fails (rate limit, server error, network
error), the same request is answered by **Alpaca** straight away, so live
prices, alerts, the minute recorder and the history chart keep working. After 3
failures in a row the app stays on Alpaca for 5 minutes, then tries Yahoo again.
An unknown ticker is not treated as an outage. While Alpaca is in use, the page
shows "Yahoo Finance isn't responding — showing backup prices from Alpaca", and
the history panel names Alpaca as the source.

**Setup:** create a free Alpaca **Paper Only** account (email only, no funding),
create API keys for it, and put them in `.env` as `ALPACA_API_KEY_ID` and
`ALPACA_API_SECRET_KEY`. For the cloud, store them in Secret Manager once (paste
each value when prompted; it isn't shown or saved in your shell history), then
redeploy. Works in zsh and bash:

```bash
printf 'Alpaca Key ID: '; read -rs v; echo
printf '%s' "$v" | gcloud secrets create alpaca-api-key-id --project market-watch-fr299 --replication-policy automatic --data-file=-
printf 'Alpaca Secret Key: '; read -rs v; echo
printf '%s' "$v" | gcloud secrets create alpaca-api-secret-key --project market-watch-fr299 --replication-policy automatic --data-file=-
unset v
```

To change a key later, use `gcloud secrets versions add <name> --data-file=-` the
same way, then redeploy.

`deploy.sh` notices the two secrets, lets the Cloud Run service account read
them, and passes them to the app as environment variables.

**What Alpaca's free plan gives (and doesn't):**

| | From Alpaca |
|---|---|
| Live price | Real-time, but from the **IEX exchange only**: usually within cents of the consolidated price; thinly traded tickers can show a last trade that's minutes old; few after-hours trades |
| Change vs previous close | Official full-market close (matches Yahoo) |
| Day high/low, volume | Full-market, up to 15 minutes old (the free plan's limit), plus IEX for the last 15 minutes. Volume includes extended hours, so it's a few % above Yahoo's |
| Market state | NYSE clock: pre / open / post / closed |
| History chart | Full-market bars back to **2016** (Yahoo's "Max" goes further); last 15 minutes of intraday charts from IEX |
| Coverage | **US stocks and ETFs only.** Indices (`^GSPC`), FX, futures, crypto and non-US listings keep their last Yahoo price and are shown as unavailable, never as "not found" |
| Rate limit | 200 calls/minute (Market Watch uses ~5–10 while on backup) |

Minutes recorded while Yahoo was down have `source = 'alpaca'` in BigQuery.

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
7. Click a ticker's symbol (📈) to open its **price chart**. See [Price history chart](#price-history-chart).

Price direction is shown by ▲/▼ arrows and +/− signs as well as color, and
screen readers announce it too.

## Price history chart

Click a symbol in the watchlist to open its chart. Pick a range with the tabs:
**1D · 5D · 1M · 6M · YTD · 1Y · 5Y · Max**. The tabs work with the arrow keys.

- **Header:** the latest price and the change over the range, with ▲/▼ and +/−
  as well as color. 1D measures from the previous close; the other ranges
  measure from the first point.
- **Chart:** hover over the line, or focus it and use ←/→ (Shift for bigger
  steps), Home or End, to read the price at any point.
  - 1D uses a 9:30–16:00 time axis with a dotted previous-close line, and
    breaks the line where minutes are missing.
  - Longer ranges space points evenly, so nights, weekends and holidays
    don't leave gaps.
- **Below the chart:** open, high and low for the range (plus the previous
  close on 1D), and where the data came from.
- 1D and 5D refresh every minute while the page is visible.

**Where the data comes from** (`GET /api/history?symbol=AAPL&range=5D`):

| Range | Point spacing | From BigQuery when… |
|---|---|---|
| 1D | 1 minute | the latest session was recorded from its open (within 5 min) up to its close, or up to the last 10 minutes while the market is open |
| 5D | 5 minutes | the same holds for the last 5 weekday sessions |
| 1M | 30 minutes | recording covers the whole month |
| 6M, YTD, 1Y | 1 day (last price each day) | recording covers the whole range |
| 5Y | 1 week | recording covers the whole range |
| Max | 1 month | never: always online |

If BigQuery doesn't fully cover the range, isn't enabled (local runs), or
can't be read, the server fetches the range from Yahoo Finance instead. The
chart is labeled **Recorded** or **Online** and says why. Online data is shown
but **not stored**: BigQuery keeps only what the recorder captured. Responses
are cached on the server, from 1 minute (1D, 5D) to 1 hour (5Y, Max).

Limits: exchange holidays aren't modelled, so on a holiday the chart uses the
online source, which shows the last session that traded. Yahoo keeps 1-minute
bars for only a few weeks, so minutes that were never recorded can't be
recovered later.

## iPhone and phone alerts

The cloud app works as an iPhone **Home Screen app** (iOS 16.4+), with a phone
layout and push notifications for stop/target alerts while the app is closed:
the server checks alerts every minute during regular market hours and sends them
to every device where **Turn on alerts on this device** was tapped. Steps for
users: [docs/user-guide.md §10](docs/user-guide.md#10-on-iphone-home-screen-app-and-phone-alerts).
How it works: [docs/how-it-works.md](docs/how-it-works.md#cloud-alerts-server-side-checks-and-push).

## Tests

`npm test` runs 155 tests covering:

- **Trigger logic** (`web/test/triggers.test.ts`): long/short, stop/target, both sides of each boundary including exact equality, firing only once across repeated polls, disarm/re-arm.
- **Level validation** (`web/test/levels.test.ts`): ordering errors vs. breach warnings.
- **Symbol validation** (`server/test/symbols.test.ts`, `server/test/quoteService.test.ts`, `server/test/api.test.ts`): format rules, unknown symbols, provider down → "couldn't validate" instead of "invalid", and the AAPL + MSFT + invalid scenario over HTTP.
- **Yahoo adapter with mocked responses** (`server/test/yahooAdapter.test.ts`): field mapping, extended-hours prices, missing fields, delisted/no-price symbols, market-state mapping, 429/5xx/network error classification.
- **Alpaca adapter with mocked responses** (`server/test/alpaca.test.ts`): share-class symbols, market phases, official previous close vs IEX, full-market volume, unknown/delisted/non-US symbols, a malformed symbol not failing the batch, caching, 401/403/429/5xx/network errors, intraday history (regular hours only, IEX tail, previous close) and paging.
- **Failover** (`server/test/failover.test.ts`): Yahoo first; Alpaca on outages only; both failing; staying on Alpaca after 3 failures and returning to Yahoo; symbols the backup can't quote keep their last price instead of becoming "not found".
- **Caching and backoff** (`server/test/quoteService.test.ts`): one batched call, TTL, concurrent request collapsing, exponential backoff with a cap, stale data served during outages, recovery.
- **Price history** (`server/test/history.test.ts`, `server/test/historyApi.test.ts`, `web/test/history.test.ts`): New York time across daylight saving, session windows per range, when recorded data counts as complete, BigQuery vs online choice and fallbacks, holidays, previous close, Yahoo chart mapping, API errors, and the chart's axes, gaps and scales.
- **Cloud recorder** (`server/test/recorder.test.ts`, `server/test/bigquery.test.ts`, `server/test/watchlistApi.test.ts`): minute bucketing, regular-session filtering, retries, one write per minute even with overlapping or retried calls, MERGE keyed on symbol + minute, typed BigQuery parameters, watchlist sync API.

## Cloud deployment (GCP) and 1-minute price history

Deployed to project **`market-watch-fr299`** in **`us-central1`**.

```mermaid
flowchart LR
  B[Browser] -->|Sign in with Google<br/>approved users only| S[Cloud Run service<br/>market-watch<br/>web app + API, 1 instance]
  B -. watchlist changes .-> S
  S -->|PUT /api/watchlist| WL[(BigQuery<br/>market_watch.watchlist)]
  SCH[Cloud Scheduler<br/>every minute, Mon–Fri 09:00–15:59 ET] -->|POST /internal/record<br/>OIDC| S
  S -->|1 batched quote call| Y[(Yahoo Finance)]
  S -.->|only when Yahoo fails| A[(Alpaca)]
  S -->|MERGE 1 row per ticker per minute| T[(BigQuery<br/>market_watch.price_ticks)]
```

### What gets stored

`market_watch.price_ticks`: one snapshot per ticker per minute while that
ticker's market is in its **regular session**. Pre-market, post-market,
holidays and early closes are skipped automatically, because the recorder checks
Yahoo's market state for every quote.

| Column | Type | Notes |
|---|---|---|
| `symbol` | STRING | Unique together with `minute_ts` |
| `minute_ts` | TIMESTAMP | Start of the UTC minute |
| `price` | FLOAT64 | Last trade price at snapshot time |
| `change`, `change_pct` | FLOAT64 | vs. previous close |
| `day_high`, `day_low` | FLOAT64 | |
| `volume` | INT64 | Cumulative session volume |
| `market_state` | STRING | Always `open` for recorded rows |
| `price_time` | TIMESTAMP | Yahoo's timestamp of the trade behind `price` |
| `currency` | STRING | |
| `source` | STRING | `yahoo`, or `alpaca` for minutes recorded while Yahoo was down. Empty for rows before 2026-12-22 (all Yahoo) |
| `recorded_at` | TIMESTAMP | When the row was written |

- The table is partitioned by day on `minute_ts` and clustered by `symbol`, so queries over a date range for a few tickers read very little data.
- **Data is kept forever** (no partition expiration).
- `market_watch.price_ticks_clean` is a view that always returns at most one row per `(symbol, minute_ts)`. **Query the view.** Writes are already de-duplicated, but the view is a safety net for the brief moment during a redeploy when two app instances could overlap.
- `market_watch.watchlist` holds each user's tickers (`user_id` is their Google account). The app writes it whenever someone adds, removes or reorders tickers, and the recorder captures every approved user's tickers. `alerts`, `alert_events` and `push_subscriptions` are per user in the same way.
- `market_watch.users` lists everyone who asked for access, with the admin's decision.

Example query: one ticker's prices for today.

```sql
SELECT minute_ts, price, volume
FROM `market-watch-fr299.market_watch.price_ticks_clean`
WHERE symbol = 'AAPL' AND DATE(minute_ts) = CURRENT_DATE()
ORDER BY minute_ts;
```

### Accounts: sign-in and approval

The service URL is public, but only approved people can use the app:

1. Someone opens the link and signs in with Google.
2. A new account sees a **Request access** form (name and a reason). Every
   address in `ADMIN_EMAILS` gets an email with a link to **`/admin`**, plus a
   notification on each of their devices with alerts turned on. In the app, a
   red count next to **Access requests** (and in the tab title) shows how many
   are waiting.
3. On `/admin` an admin approves or rejects the request; the person is emailed
   the decision. Access can be removed later (no email) and restored.
4. Each approved person has their **own** watchlist, alert levels, alert history
   and push devices. Recorded price history is shared.

Admins are always allowed and don't need to ask. Removing someone's access takes
effect on their next request, and their alerts stop being checked. Signing out
also turns off alerts on that device, so the next person to use it doesn't get
your notifications.

The cloud app lives at a different address from your local one, so it starts
with an empty browser watchlist and loads your list stored in BigQuery. After
that, the browser's list is the source of truth and is pushed to BigQuery on
every change.

#### One-time setup

1. **OAuth client.** In the Cloud Console, **Google Auth Platform → Clients**,
   use a client of type **Web application** (the one made for IAP works). Add:
   - Authorized JavaScript origin: the service URL, e.g. `https://market-watch-….run.app`
   - Authorized redirect URI: `<service URL>/auth/google/callback` (used by the
     iPhone Home Screen app, where Google's popup doesn't work reliably)
   - For local testing, also `http://localhost:5173` and `http://localhost:8787` as origins.
2. **Publish the consent screen.** In **Audience**, click **Publish app** so it is
   **In production**. While it is in *Testing*, only listed test users can sign in.
   The app asks only for basic profile and email, which doesn't need Google's review.
3. **Data, secrets and email.** Run setup once more. It creates the `users`
   table and the session key, adds `user_id` to the existing tables, assigns
   data from before accounts to `OWNER_EMAIL`, and stores the Gmail App Password.
   To reuse DocMind's App Password, copy its secret:
   ```bash
   PROJECT_ID=market-watch-fr299 OWNER_EMAIL=you@gmail.com \
     SMTP_PASSWORD_FROM=<docmind project>/docmind-smtp-password infra/setup.sh
   ```
   (or `SMTP_PASSWORD=<app password>`; the value is piped into Secret Manager and never printed).
4. **Deploy:**
   ```bash
   PROJECT_ID=market-watch-fr299 ADMIN_EMAILS=you@gmail.com \
     GOOGLE_CLIENT_ID=<client id> SMTP_USERNAME=you@gmail.com infra/deploy.sh
   ```
   This turns IAP off and makes the URL public; the app's sign-in protects it.

### Scripts (`infra/`)

| Script | What it does |
|---|---|
| `PROJECT_ID=… [OWNER_EMAIL=…] [SMTP_PASSWORD_FROM=…] infra/setup.sh` | One-time and safe to re-run: enables APIs; creates the BigQuery dataset, tables and view (and adds newer columns such as `source` and `user_id`), the session key and email-password secrets, the Artifact Registry repo, and two service accounts. Grants least-privilege access: the runner can edit only the `market_watch` dataset. |
| `PROJECT_ID=… ADMIN_EMAILS=… GOOGLE_CLIENT_ID=… [SMTP_USERNAME=…] infra/deploy.sh` | Builds with Cloud Build and deploys the Cloud Run service (public URL, Google sign-in, max 1 instance) and the every-minute Cloud Scheduler job. `SKIP_BUILD=1 TAG=…` reuses an existing image. Passes the Alpaca keys and VAPID keys from Secret Manager when they exist. |
| `PROJECT_ID=… infra/teardown.sh` | Removes the scheduler and service. Data is **kept** unless `DELETE_DATA=yes`. |

Google credentials come from the service accounts attached to Cloud Run. No key files exist anywhere. The Alpaca keys, VAPID keys, session key and Gmail App Password live in Secret Manager.

### Cost (estimate, ~20 tickers)

| Item | Approx. monthly |
|---|---|
| Cloud Scheduler (1 job) | Free (3 free jobs per billing account) |
| Cloud Run (~8,200 short requests/month, scales to zero overnight) | Free tier |
| BigQuery storage (~2 MB per ticker per year) | Free tier (10 GB) |
| BigQuery queries (one small MERGE per minute) | Free tier (1 TB/month) |
| Cloud Build / Artifact Registry | Pennies per deploy; images ~100 MB each |

### Cloud limitations

- **Gaps are possible.** Each snapshot is taken live, so a minute that fails can't be filled in afterwards. With the Alpaca backup, a Yahoo outage or rate limit no longer causes gaps for US stocks, but a redeploy (expect a missed minute or two) or both sources failing still can. Failures appear in Cloud Logging as `record failed`.
- **Timing:** Cloud Scheduler fires a few seconds after each minute starts, and a call takes about 2.5 s. `recorded_at` shows the exact time.
- **Regular session only**, scheduled on US Eastern hours. Tickers on non-US exchanges are recorded only while their own regular session overlaps 09:30–16:00 ET.

## Known limitations

- **Unofficial data source.** Yahoo Finance has no official public API. `yahoo-finance2` uses undocumented endpoints that can change or break without notice.
- **Delays.** Quotes are *near* real-time at best. Many exchanges are delayed (often 15 minutes; shown per row as "delayed 15m"), and our cache adds up to `CACHE_TTL_MS`. Don't rely on this for time-critical decisions.
- **Rate limits.** Yahoo throttles heavy use (HTTP 429). The server batches symbols, caches results and backs off, but many tabs or users behind one IP can still be throttled. With Alpaca keys set, the app switches to Alpaca; without them, the UI shows a banner and the stale indicator.
- **Backup prices are IEX-only.** On the free plan, Alpaca's live prices come from one exchange (see "Backup data source").
- **Terms of service.** Automated access to Yahoo Finance may conflict with Yahoo's terms. This project is for personal, non-commercial use. For anything else, use a licensed provider through a new `MarketDataProvider` adapter.
- **Alerts with the page closed: cloud only, once a minute, regular hours.** Locally, alerts are evaluated only in the open browser tab (polling pauses while it's hidden). In the cloud, the server also checks them once a minute, 9:30–16:00 ET on weekdays, and sends Web Push to devices with alerts on (iPhone: Home Screen app, iOS 16.4+). A price that crosses and comes back within a minute, outside those hours with no page open, is missed.
- **Polling, not streaming.** A price that moves through a level and back within one refresh interval is missed.
- **Extended hours.** Alerts use the most recent trade, including pre-/post-market. That price can sit outside the regular-session day high/low shown in the row.
- **Single user.** Locally, data lives in this browser's `localStorage`. In the cloud, the watchlist, alerts and alert history are shared by all your devices.
- **Delisted symbols** look the same as unknown symbols to Yahoo, so both are reported as "not found (invalid or delisted)".

## Assumptions made for unresolved placeholders

| Placeholder | Choice |
|---|---|
| `REFRESH_INTERVAL` | 15 s (`VITE_REFRESH_INTERVAL_MS`) |
| `CACHE_TTL` | 10 s (`CACHE_TTL_MS`) |
| Position side | LONG **and** SHORT, chosen per ticker |
| After firing | FIRE_ONCE_THEN_DISARM, with a manual **Re-arm** button. Stop and target are tracked independently. |
| Yahoo library | `yahoo-finance2` (Node) v4.0.6 |
| Users | Cloud: Google sign-in, admin approval, data per user (see "Accounts"). Local: one user, no sign-in. |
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
