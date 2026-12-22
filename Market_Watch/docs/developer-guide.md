# Developer guide

For developers who will run, change, deploy or debug Market Watch. Read
[Architecture](architecture.md) first for the big picture and
[How it works](how-it-works.md) for the rules behind the behaviour.

## Run it locally

Requires **Node.js 22+**.

```bash
cd Market_Watch
cp .env.example .env     # optional; every setting has a default
npm install
npm run dev              # web on http://localhost:5173, API on :8787 (proxied)
```

| Task | Command |
|---|---|
| All tests (server + web, one runner) | `npm test` |
| Type-check both workspaces | `npm run typecheck` |
| Production build / run | `npm run build` then `npm start` → http://localhost:8787 |
| Container | `docker build -t market-watch . && docker run -p 8787:8787 market-watch` |

Locally there's no BigQuery: the watchlist lives only in the browser, nothing is
recorded, and the chart always uses online history ("Recorded history isn't
enabled here"). To try the **Alpaca backup**, add `ALPACA_API_KEY_ID` and
`ALPACA_API_SECRET_KEY` (from a free Alpaca *Paper Only* account) to `.env`; the
startup line then says `backup: alpaca`.

All environment variables are listed in the [README](../README.md#environment-variables)
and documented in [.env.example](../.env.example). `VITE_*` variables are read at
**build** time: changing `VITE_REFRESH_INTERVAL_MS` needs a rebuild/redeploy.

## Where things are

See the layout in the [README](../README.md#project-layout). Rules of thumb:

- **Anything provider-specific** (field names, endpoints, error shapes) belongs in
  that provider's file under `server/src/providers/`, with its assumptions in the
  header comment. Nothing else may depend on a provider's response shape.
- **Logic is in pure functions** (`triggers.ts`, `levels.ts`, `staleness.ts`,
  `market.ts`, chart maths in `lib/history.ts`) so it's testable without a
  browser or network. Components and routes stay thin.
- **The server never trusts input:** symbols are normalized and pattern-checked;
  BigQuery uses typed parameters.

## Tests

`npm test` runs vitest over `server/test/` and `web/test/` (155 tests). No test
touches the network or a real cloud service; providers are tested with recorded,
trimmed response shapes.

| Area | Test file |
|---|---|
| Alert trigger rules, fire-once | `web/test/triggers.test.ts` |
| Level validation | `web/test/levels.test.ts` |
| Stale detection, symbol parsing, storage (web) | `web/test/misc.test.ts` |
| Chart maths | `web/test/history.test.ts` |
| Symbol parsing/validation | `server/test/symbols.test.ts`, `quoteService.test.ts`, `api.test.ts` |
| Yahoo adapter | `server/test/yahooAdapter.test.ts` |
| Alpaca adapter | `server/test/alpaca.test.ts` |
| Failover | `server/test/failover.test.ts` |
| Cache/backoff | `server/test/quoteService.test.ts` |
| History (ranges, NY time, source choice) | `server/test/history.test.ts`, `historyApi.test.ts` |
| Recorder, BigQuery SQL, watchlist API | `server/test/recorder.test.ts`, `bigquery.test.ts`, `watchlistApi.test.ts` |

Run one file with `npx vitest run server/test/alpaca.test.ts`. Add a test with
every behaviour change; for a new provider, copy the style of
`alpaca.test.ts` (a fake `fetch` routed by URL).

## Common changes

### Add a market-data provider

1. Create `server/src/providers/<name>.ts` implementing `MarketDataProvider`
   (see [types.ts](../server/src/providers/types.ts)):
   - `getQuote` must make **one** upstream request for the whole batch and leave
     unknown symbols out (not throw).
   - Throw `ProviderError` with `retryable: true` for 429/5xx/network and
     `status: 404` for unknown symbols. Failover and backoff depend on this.
   - Implement `getQuoteBatch` if some symbol types can't be served, and
     `getHistory` if the provider has bars.
   - Document every assumption about the upstream response in the file header.
2. Add a case to `createProvider` in [index.ts](../server/src/index.ts) and its
   variables to `.env.example` and the README.
3. Tests with mocked responses: mapping, unknown symbol, every error class.
4. Keys: `.env` locally; Secret Manager in the cloud, wired in `infra/deploy.sh`
   like the Alpaca secrets.

### Add a field to quotes

Update `Quote` in **both** `server/src/providers/types.ts` and
`web/src/lib/types.ts`, fill it in every provider's mapper, then show it in
`QuoteRow.tsx`. To record it too, see the next section.

### Add a column to the BigQuery price table

1. `infra/schema/price_ticks.json` (for new projects).
2. An `ALTER TABLE … ADD COLUMN IF NOT EXISTS` in `infra/setup.sh` (for existing
   ones), then run `PROJECT_ID=market-watch-fr299 infra/setup.sh`. **Before**
   deploying the code: the recorder's MERGE names every column.
3. `TickRow` in `server/src/storage/types.ts`, `TICK_TYPES` in
   `server/src/storage/bigquery.ts`, `toTickRow` in `server/src/recorder.ts`.
4. Keep new columns `NULLABLE` so existing rows stay valid.

### Change an alert rule

Edit `isLevelHit` / `evaluateItem` in `web/src/lib/triggers.ts` and the save-time
checks in `web/src/lib/levels.ts`, then the hint text in
`components/LevelsEditor.tsx`. Keep the "fires only while `armed`" rule: it's what
makes alerts idempotent. Update `triggers.test.ts` for both sides of every
boundary.

## Deploy to Google Cloud

Prerequisites: `gcloud` and `bq` installed and signed in with an account that owns
the project.

```bash
# One-time, safe to re-run (APIs, dataset/tables/view, secrets, repo, service accounts, IAM).
# OWNER_EMAIL assigns data from before accounts; SMTP_PASSWORD_FROM copies an
# existing Gmail App Password secret (e.g. DocMind's).
PROJECT_ID=market-watch-fr299 OWNER_EMAIL=you@gmail.com \
  SMTP_PASSWORD_FROM=<project>/<secret> infra/setup.sh

# Build and deploy
PROJECT_ID=market-watch-fr299 ADMIN_EMAILS=you@gmail.com \
  GOOGLE_CLIENT_ID=<OAuth web client ID> SMTP_USERNAME=you@gmail.com infra/deploy.sh
```

- `SKIP_BUILD=1 TAG=<existing tag>` redeploys an existing image (fast rollback).
- **Always pass `ADMIN_EMAILS`, `GOOGLE_CLIENT_ID` and `SMTP_USERNAME`**: the
  script sets the service's settings from them on every deploy.
- The OAuth client and consent-screen setup is manual and done once; see the
  README section [Accounts](../README.md#accounts-sign-in-and-approval).
- Alpaca keys: create the two secrets once (README,
  [Backup data source](../README.md#backup-data-source-alpaca)); `deploy.sh`
  picks them up automatically.
- Work on a branch and open a pull request; don't push to `main` directly.

After every deploy, check (commands below): the startup log line says
`sign-in: google`, an anonymous API call gets **401**, and a manual scheduler run
returns **200**.

## Debugging runbook

Set these first:

```bash
P=market-watch-fr299; R=us-central1
URL=$(gcloud run services describe market-watch --project $P --region $R --format 'value(status.url)')
```

### Health checks

```bash
# Which revision is serving, and its env (secrets show as references)
gcloud run services describe market-watch --project $P --region $R \
  --format 'value(status.latestReadyRevisionName)'

# Startup line: provider, backup, watchlist sync, recorder
gcloud logging read 'resource.type="cloud_run_revision" AND textPayload:"Market Watch API"' \
  --project $P --freshness 1d --limit 3 --format 'value(timestamp, textPayload)'

# Sign-in protecting the API? Expect 401 without a session
curl -s -o /dev/null -w '%{http_code}\n' "$URL/api/watchlist"

# Scheduler token audience: must be the service URL
gcloud scheduler jobs describe market-watch-every-minute --location $R --project $P \
  --format 'value(httpTarget.oidcToken.audience)'

# Run the recorder once now, then read the result
gcloud scheduler jobs run market-watch-every-minute --location $R --project $P
gcloud logging read 'resource.type="cloud_run_revision" AND jsonPayload.message:"record"' \
  --project $P --freshness 5m --limit 5 --format 'value(timestamp, jsonPayload.status, jsonPayload.error)'
```

Recorder statuses: `recorded` (with `recorded`, `skipped`, `missing` symbol
lists), `market_closed` (normal outside 9:30–16:00 ET and on holidays),
`empty_watchlist`, `busy`, `already_recorded`, or `record failed` with an error.

### Useful BigQuery queries

```sql
-- Minutes recorded per day and ticker (a full session is 390)
SELECT DATE(minute_ts, "America/New_York") AS day, symbol, COUNT(*) AS minutes
FROM `market-watch-fr299.market_watch.price_ticks_clean`
GROUP BY day, symbol ORDER BY day DESC, symbol;

-- Which source supplied the data (alpaca = Yahoo was down)
SELECT DATE(minute_ts, "America/New_York") AS day, IFNULL(source, "yahoo (before 2026-12-22)") AS source, COUNT(*) AS rows
FROM `market-watch-fr299.market_watch.price_ticks_clean`
GROUP BY day, source ORDER BY day DESC;

-- Gaps today: minutes where the next recorded minute is more than 1 minute later
SELECT symbol, minute_ts, next_ts
FROM (
  SELECT symbol, minute_ts, LEAD(minute_ts) OVER (PARTITION BY symbol ORDER BY minute_ts) AS next_ts
  FROM `market-watch-fr299.market_watch.price_ticks_clean`
  WHERE DATE(minute_ts, "America/New_York") = CURRENT_DATE("America/New_York"))
WHERE TIMESTAMP_DIFF(next_ts, minute_ts, MINUTE) > 1;

-- What the recorder will record
SELECT * FROM `market-watch-fr299.market_watch.watchlist` ORDER BY position;
```

Always query the `price_ticks_clean` view, not the raw table.

### Symptoms and fixes

| Symptom | Likely cause | Check / fix |
|---|---|---|
| Recording stopped; scheduler runs show 403 | The app didn't accept the scheduler's token: audience isn't the service URL, or `SCHEDULER_AUDIENCE` / `SCHEDULER_SA_EMAIL` aren't set (startup warns) | Audience check above; redeploy with `deploy.sh`, which sets both and re-creates the scheduler. |
| "Sign in with Google" shows an error or no button | The service URL isn't an authorized JavaScript origin on the OAuth client, or `GOOGLE_CLIENT_ID` is wrong | Add the origin in Google Auth Platform → Clients; compare the client ID. |
| Sign-in works for you but not for a friend ("access blocked" from Google) | Consent screen still in *Testing* | Google Auth Platform → Audience → **Publish app**. |
| Home Screen app sign-in returns to "couldn't be verified" | `<service URL>/auth/google/callback` isn't an authorized redirect URI | Add it on the OAuth client. |
| No access-request emails | `SMTP_USERNAME` not passed to deploy, or `market-watch-smtp-password` empty (the admin page shows a warning) | Logs: `email skipped` or `email failed`; re-run `setup.sh` with `SMTP_PASSWORD_FROM`, redeploy with `SMTP_USERNAME`. A wrong App Password logs `email failed`. |
| Recorder logs `market_closed` during market hours | Every quote's market state isn't `open` (provider reports otherwise, or a holiday) | Compare with the quote's `marketState` in the app; check the exchange calendar. |
| Recorder logs `empty_watchlist` | The cloud watchlist is empty | Open the cloud app with your watchlist (it pushes on change), or query `watchlist`. |
| `record failed` with Yahoo errors, gaps in data | Yahoo rate-limiting Cloud IPs, or an outage, with no backup | Check the startup line says `backup: alpaca`; check the Alpaca secrets exist. |
| App shows the Alpaca banner a lot | Yahoo failing from Cloud Run | `source` query above; it's expected occasionally. Persistent → investigate Yahoo (library update, rate limit). |
| "Alpaca rejected the API key" | Wrong or reset keys (resetting a paper account regenerates them) | New keys → `gcloud secrets versions add alpaca-api-key-id --data-file=-` (and the secret key) → redeploy. |
| "Alpaca refused the request: subscription does not permit…" | Asked for full-market data newer than 15 min on the free plan | Bug in `alpaca.ts` time maths; the end time must be ≥ 16 min ago. |
| Data stale pill in the browser | Network down, or upstream failing and backing off | The response's `upstream.error` is shown in the banner; server logs show provider errors. |
| A ticker shows "not found" but it exists | Yahoo answered without it (renamed/delisted, or Yahoo glitch) | `GET /api/quotes?symbols=X` locally; compare with Yahoo's website. |
| Chart says "Recorded prices start …" | BigQuery doesn't cover the whole range yet; online data used | Expected until enough history is recorded. |
| No phone alerts; startup line says `push: off` | VAPID secrets missing or not attached | `gcloud secrets list`; run `setup.sh`, then redeploy. |
| Logs show `push` with `removed: 1` | The device unsubscribed or the app was removed from its Home Screen | Expected; turn alerts on again on that device. |
| Logs show `push: send failed (403)` | VAPID key/subject mismatch (keys rotated, or a bad `VAPID_SUBJECT`) | Subject must be the https service URL; after rotating keys every device must turn alerts on again. |
| Logs show `alerts: … failed` | A BigQuery write for alerts failed; the in-memory state is still right until the next restart | Check the BigQuery error; the next change of that ticker rewrites the row. |
| `bq`/`gcloud` print urllib3 warnings | Local SDK packaging | Harmless. |

### Reproduce a problem locally

- **Yahoo outage / failover:** run the server with a primary that throws a
  retryable `ProviderError` (wrap `YahooProvider` in a small test script that
  builds `createApp` with `FailoverProvider(failingYahoo, alpaca)`), or write a
  unit test in `failover.test.ts`.
- **Network loss:** start `npm run dev`, then turn Wi-Fi off; the stale pill
  should appear within two refreshes and clear after reconnecting.
- **A specific minute's data:** the BigQuery queries above, filtered by symbol and
  `minute_ts`.

## Known rough edges

- `server/src/recorder-main.ts` is the entry point of the **old** Cloud Run job
  (replaced by `POST /internal/record`). It's kept for running one recording pass
  by hand and uses Yahoo **only**, without the Alpaca backup.
- Scripts assume the project ID `market-watch-fr299` in examples; pass
  `PROJECT_ID` for any other project (`infra/config.sh` holds every other name).
- The `bq` CLI on some machines prints `RequestsDependencyWarning`; harmless.
- Cloud alerts rely on **one** Cloud Run instance (alert state in memory). Raising
  `--max-instances` above 1 would need the fire-once check moved into the
  database (e.g. a conditional `UPDATE … WHERE state = 'armed'`).
- Push can't be tested end to end locally (no BigQuery, and iPhone push needs
  the deployed https app). Unit tests cover it with a fake sender; on a device,
  use **Send test notification**.

## Cost and budget

Everything stays within Google Cloud's free tiers for a personal watchlist (about
$0/month): Cloud Run scales to zero outside market hours, BigQuery reads are tiny,
one scheduler job, two secrets. Images in Artifact Registry grow by ~40 MB per
deploy; delete old ones past 0.5 GB. A **$5/month budget alert** emails the billing
admins at 50%, 90% and 100% (and on a forecast to exceed it); it doesn't stop
spending.
