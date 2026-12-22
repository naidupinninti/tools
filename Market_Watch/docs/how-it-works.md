# How it works

For developers. The rules behind Market Watch's behaviour, and why they were
chosen. Each section names the file to read for the full detail; the
[architecture](architecture.md) page shows where those files sit.

## 1. Getting quotes: batch, cache, back off

*File: [server/src/quoteService.ts](../server/src/quoteService.ts)*

Every browser polls `GET /api/quotes` every 15 s. The `QuoteService` makes sure
the upstream provider sees as little of that as possible:

1. **Cache per symbol.** A quote (or "this symbol doesn't exist") is reused for
   `CACHE_TTL_MS` (default 10 s).
2. **One batch per refresh.** All symbols whose cache has expired go to the
   provider in **one** call.
3. **One refresh at a time.** If a refresh is already running, other requests
   wait for it instead of starting their own.
4. **Exponential backoff.** After a *retryable* failure (429, 5xx, network), no
   new upstream call is made for `BACKOFF_BASE_MS × 2^(failures−1)`, capped at
   `BACKOFF_MAX_MS` (2 s, 4 s, 8 s … 60 s). Meanwhile the **last known quotes keep
   being served**, with `upstream.ok = false`, the error, and `retryInMs`. The
   first success resets the counter.
5. **Honest age.** `asOf` is when the *oldest* returned quote was fetched; the
   browser uses it for the stale indicator.

Each symbol in a response ends up in exactly one list:

| List | Meaning |
|---|---|
| `quotes` | Have data (possibly from cache). |
| `notFound` | The provider answered and doesn't know this symbol (invalid or delisted). |
| `unavailable` | No data yet: the provider is failing, or the serving (backup) source can't quote this kind of symbol. **Never** reported as invalid. |

**Validation** (`GET /api/validate`) goes through the same quote path, so adding
a ticker costs nothing extra and is cached. If any symbol is `unavailable`, the
whole validation fails with 503 ("couldn't validate right now") rather than
wrongly calling a real ticker invalid.

### Which price is "the price"

*File: [server/src/providers/yahoo.ts](../server/src/providers/yahoo.ts)*

The quote's `price` is the **most recent trade across regular, pre- and
post-market** (Yahoo's `preMarketPrice`/`postMarketPrice` win when they're newer
than the regular-market price). `change` is computed from that price against the
previous regular close. Day high/low and volume are regular-session figures.
Yahoo's market states map as: `REGULAR` → open, `PRE`/`PREPRE` → pre,
`POST`/`POSTPOST` → post, `CLOSED` → closed, anything else → unknown.

## 2. Failover: Yahoo first, Alpaca when Yahoo fails

*Files: [providers/failover.ts](../server/src/providers/failover.ts), [providers/alpaca.ts](../server/src/providers/alpaca.ts)*

`FailoverProvider` wraps both sources and applies the same rules to quotes,
validation and history:

```mermaid
stateDiagram-v2
  [*] --> Primary
  Primary --> Primary: success (failure count = 0)
  Primary --> Primary: outage → answer from backup, count += 1
  Primary --> Backup: 3rd outage in a row
  Backup --> Backup: for 5 minutes, ask backup only
  Backup --> Primary: 5 minutes passed (or backup fails)
```

- **Outage** = a retryable `ProviderError` (429, 5xx, network) or any unexpected
  error. The same request is retried on Alpaca **immediately**, so the user sees
  no gap.
- **Not an outage** = a non-retryable error such as "unknown symbol" or a bad
  request. It's returned as-is; switching wouldn't help.
- **Both fail** → one retryable error naming both causes; `QuoteService` then
  backs off and serves the last known data.
- Results are tagged with `source`, which drives the browser's backup banner, the
  chart's source label and the `source` column in BigQuery.

### How Alpaca quotes are built

Alpaca's free plan gives real-time prices from **one exchange (IEX)** and
full-market ("SIP") data only when it's **at least 15 minutes old**. To get as
close as possible to Yahoo:

| Quote field | Taken from | Why |
|---|---|---|
| `price`, `priceTime` | IEX latest trade (snapshot) | Only real-time source on the free plan. |
| Previous close | Last full-market **daily bar** before the trade's New York date | Matches the official close (e.g. 337.76); IEX's own close differs. |
| `dayHigh` / `dayLow` | Max/min of today's full-market daily bar and today's IEX bar | Full market up to 15 min ago, plus the latest IEX trades. |
| `volume` | Today's full-market daily bar | IEX volume would be a few percent of the real figure. Includes extended hours, so a few % above Yahoo's. |
| `marketState` | `GET /v3/clock?markets=XNYS` phase: pre → pre, core → open, post → post, overnight/closed → closed | Cached 1 minute. |
| `name` | `GET /v2/assets/{symbol}`, "Common Stock" suffix removed | Cached 24 hours. |

Other details:

- **Symbols:** Alpaca covers US stocks and ETFs (`^[A-Z]{1,6}([.-][A-Z])?$`).
  Yahoo's `BRK-B` is sent as `BRK.B`. Anything else (indices, FX, futures, crypto,
  non-US listings) is returned in `unavailable`, so it keeps its last Yahoo quote.
- **One bad symbol** makes Alpaca reject the whole snapshot request with 400
  "invalid symbol: X"; the adapter drops X and retries.
- **Daily bars** are cached 2 minutes; the clock, names and daily bars failing
  never fails the quote (it falls back to IEX bars or `unknown`).
- **History:** full-market bars up to 16 minutes ago; for intraday charts the last
  15 minutes come from IEX; only 9:30–16:00 New York bars are kept;
  split-adjusted; pages followed via `next_page_token`. Alpaca's data starts in
  2016, so "Max" is shorter than Yahoo's.
- **Errors:** 401 → "check the API keys" (not retried), 403 → plan restriction
  (not retried), 404 → unknown, 429/5xx/network → retryable.

## 3. Alerts

*Files: [web/src/lib/triggers.ts](../web/src/lib/triggers.ts), [web/src/lib/levels.ts](../web/src/lib/levels.ts), [web/src/App.tsx](../web/src/App.tsx)*

Alerts are evaluated **in the browser** by pure functions, after every successful
refresh and immediately after saving or re-arming a level.

**Trigger rule** (`isLevelHit`), evaluated against the quote's `price`:

| Side | Stop hit | Target hit |
|---|---|---|
| Long | `price <= stop` | `price >= target` |
| Short | `price >= stop` | `price <= target` |

Equality counts as hit.

**Fire once (idempotency).** A level fires only while its state is `armed`, and
firing sets it to `triggered` in the same step. Re-evaluating the same or any later
price can't fire it again; only **Re-arm** puts it back to `armed`. The watchlist
is held in a React ref as well as state, so two evaluations in quick succession
both see the updated state, and the same crossing can never notify twice. Each
event has a unique id that is also the OS notification `tag`, so the OS drops
duplicates too.

**Save-time checks** (`checkLevels`): stop must be below target for long and above
for short (**error**, blocks saving). A level already breached at the current price
is a **warning** only; it fires on the immediate re-evaluation.

**Firing** (`fire` in `App.tsx`):

1. Adds an on-screen toast (at most 5; they stay until dismissed).
2. Prepends to alert history (newest first, capped at 50, saved to `localStorage`).
3. Shows an OS notification if permission is `granted`.
4. If no OS notification could be shown and sound is on, plays a short beep
   (Web Audio, 880 Hz).

**Notification permission** is requested on the first **Save alerts** click (a
user gesture, which browsers require), never on page load. When the server
offers push, that request is skipped: the **Turn on alerts on this device**
button asks instead.

### Cloud alerts: server-side checks and push

*Files: [server/src/alerts/](../server/src/alerts/), [server/src/push/pushService.ts](../server/src/push/pushService.ts), [web/src/lib/cloudAlerts.ts](../web/src/lib/cloudAlerts.ts), [web/src/lib/push.ts](../web/src/lib/push.ts), [web/public/sw.js](../web/public/sw.js)*

Active when the server has BigQuery stores (`WATCHLIST_STORE=bigquery`). Push is
added when the VAPID keys and `VAPID_SUBJECT` are set.

- **The server owns the alert state.** `AlertService` keeps every ticker's levels
  and states in memory and writes each change through to BigQuery (`alerts`,
  `alert_events`). Cloud Run runs **one instance** (`--max-instances 1`), so that
  memory is the only live copy. Writes go one at a time in order (BigQuery can
  abort concurrent updates to one table), and a failed write is logged, not
  fatal.
- **Fire once across browser and server.** The check-and-set (`armed` →
  `triggered`) in `tryFire` runs synchronously, before any `await`, so whichever
  of the browser's `POST /api/alerts/fire` and the scheduler's minute check
  arrives first fires; the other gets `fired: false`. The browser's request also
  carries the level value, so a stale page can't fire a level that was changed.
- **Minute check.** The recorder calls `onOpenQuotes` with the quotes whose
  market is `open`, before writing the ticks. So server checks follow the
  recorder: weekdays, during the regular session. A failing check never stops
  the recording.
- **The browser mirrors the server.** On load, it uploads its own alerts once if
  the server has none (`POST /api/alerts/import`), then applies the server's
  states on each refresh. It skips applying them while one of its own writes is
  in flight, so a just-saved level isn't overwritten. All its alert writes go
  through one queue, so "set level" always reaches the server before "level
  hit". New server events become toasts; events present at load don't.
- **Push.** When an alert fires, the server sends a Web Push message to every
  subscribed device (`web-push` library: VAPID signing and encryption; TTL 1 h,
  urgency high). A 404/410 reply means the device unsubscribed or the app was
  removed, so the subscription is deleted. The service worker `sw.js` **always**
  shows a notification for a push (Safari revokes permission otherwise) and
  focuses or opens the app on tap.
- **No double notifications on one device.** When this device is subscribed,
  the page doesn't show its own OS notification; the push is the notification.
- **iPhone specifics.** Push needs the Home Screen app (iOS 16.4+), and
  `pushManager.subscribe` must run straight from a tap, so the button calls it
  first. In Safari the page shows Add to Home Screen instructions instead.

## 4. Polling and the stale indicator

*Files: [web/src/hooks/usePolling.ts](../web/src/hooks/usePolling.ts), [web/src/lib/staleness.ts](../web/src/lib/staleness.ts)*

- Polls immediately, then every `VITE_REFRESH_INTERVAL_MS` (default 15 s) **after
  the previous request finishes**, so slow responses never pile up.
- **Pauses** when the tab is hidden (Page Visibility API) and **runs immediately**
  when it becomes visible again or the browser fires `online`.
- Changing the watchlist restarts the cycle.

**Stale** means the last good upstream data is older than **2 × the refresh
interval** (30 s by default). The age is computed on the server
(`serverTime − asOf`) and applied to the browser's clock, so a wrong clock on
either side can't cause false warnings. When the network drops, the request fails,
no fresh data arrives, and the pill turns to **⚠ Data stale** within two cycles;
the next successful refresh clears it automatically.

## 5. The per-minute recorder

*Files: [server/src/recorder.ts](../server/src/recorder.ts), [server/src/storage/bigquery.ts](../server/src/storage/bigquery.ts), [infra/deploy.sh](../infra/deploy.sh)*

Cloud Scheduler calls `POST /internal/record` every minute, Mon–Fri
09:00–15:59 New York time. One recording pass:

1. Reads the watchlist from BigQuery (`market_watch.watchlist`).
2. Fixes the **minute bucket** at the start of the run (start of the current UTC
   minute), so retries land in the same minute.
3. Fetches all quotes in **one** provider call (through failover), retrying up to 2
   times on retryable errors (2 s, 4 s).
4. Keeps only quotes whose `marketState` is **open**. So pre-market, after-hours,
   holidays and early closes are skipped even though the schedule is a fixed
   timetable. If none are open: `market_closed`, nothing written.
5. Writes one row per ticker with a **MERGE** keyed on `(symbol, minute_ts)`, so
   running it twice for the same minute overwrites instead of duplicating. The
   MERGE filters on `minute_ts`, so BigQuery only touches one day's partition.

**Exactly once per minute.** `createGuardedRecorder` rejects a call while another
is running (`busy`) and a second call for a minute already recorded
(`already_recorded`). That guard is in memory, so it only works because the
service runs with **max 1 instance**. The view `price_ticks_clean` is a safety net
for the moment during a redeploy when two instances can overlap.

**The watchlist the recorder uses** comes from the browser: on load, an empty
browser adopts the cloud list; otherwise the browser is the source of truth and is
pushed to the cloud (debounced 400 ms) on every change. Alert levels stay in the
browser.

Gaps can't be back-filled: each row is a live snapshot.

## 6. Price history

*Files: [server/src/history/market.ts](../server/src/history/market.ts), [server/src/history/historyService.ts](../server/src/history/historyService.ts), [web/src/lib/history.ts](../web/src/lib/history.ts)*

**Range windows** (all in New York time; weekends roll forward to the next
session):

| Range | Window | Point spacing | Online interval |
|---|---|---|---|
| 1D | Latest session (today once the market has opened, else the last trading day), 9:30–16:00 | 1 minute | 1m |
| 5D | Last 5 sessions that actually traded | 5 minutes | 5m |
| 1M | 1 month | 30 minutes | 30m |
| 6M · YTD · 1Y | 6 months · since Jan 1 · 12 months | 1 day | 1d |
| 5Y | 60 months | 1 week | 1wk |
| Max | Everything | 1 month | 1mo |

**Recorded or online?** BigQuery is used only when it **fully covers** the window:
the first recorded minute is no later than 5 minutes after the window's first
open, and the last recorded minute is within 10 minutes of the latest session's
close (or of now, during the session). Otherwise the online provider is used, and
the response explains why in `sourceNote` ("Recorded prices start 2026-12-21…").
If BigQuery can't be read, it falls back to online too. Online data is displayed,
never stored.

**From BigQuery**, minutes are grouped into the range's buckets: open = first
price, high/low = max/min, close = last price; for 1D, the previous close is
`price − change` from the session's first rows.

**From online**, 1D/5D keep the last N session dates present in the data (handles
holidays). For 1D, the previous close is the provider's official one when the
shown session is the latest, else the last bar before the session.

**Change** is measured from the previous close for 1D and from the first point for
every other range, like Google Finance.

**Caching:** responses are cached per symbol and range: 1D/5D 1 min, 1M 5 min,
6M/YTD/1Y 30 min, 5Y/Max 1 hour; BigQuery coverage 1 min.

**Chart** (browser): 1D uses a real time axis over 9:30–16:00 and breaks the line
where minutes are missing (more than 3 min apart); other ranges space points
evenly and label period boundaries (at most 6 labels).

## 7. Security model

- **No secrets in code.** Yahoo needs none. Alpaca keys come from `.env` locally
  (git-ignored) and Secret Manager in the cloud.
- **Access:** the cloud URL is public, and the app does its own sign-in:
  - The browser gets a Google ID token from "Sign in with Google"; the server
    verifies it (signature, audience = our OAuth client, expiry, verified email)
    and sets a session cookie: HMAC-signed, `HttpOnly`, `Secure`, `SameSite=Lax`,
    30 days. The iPhone Home Screen app uses Google's redirect flow instead of
    the popup (`POST /auth/google/callback`, with Google's CSRF token checked).
  - Every `/api` call except `/api/me`, sign-in/out and `/api/access-request`
    needs an **approved** user or an admin. Status is looked up on every request,
    so approving or removing someone takes effect immediately.
  - State-changing calls from another site's `Origin` are refused.
  - New users ask for access; admins are emailed (Gmail SMTP with an App
    Password) and decide on `/admin`; the person is emailed the decision. At
    most 50 requests can wait at once. Logs never contain email addresses.
  - All data is filtered by the signed-in user; a push goes only to the
    alert owner's devices; removed users' alerts aren't checked.
  - The scheduler's call to `/internal/record` carries an OIDC token for the
    service URL; the app accepts only a valid one from the scheduler's service
    account.
- **Least privilege:** the runner service account can edit only the
  `market_watch` dataset and read only Market Watch's secrets.
- **Input handling:** symbols are upper-cased and checked against a strict
  pattern before use; BigQuery is always queried with typed parameters, and the
  only SQL built from strings uses fixed fragments.
- **No trading:** nothing in the code can place orders; Alpaca keys are for a
  paper (practice) account and only market-data and read-only endpoints are
  called.
