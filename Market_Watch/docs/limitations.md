# Limitations, assumptions and disclaimers

For everyone. What Market Watch can't do, what it assumes, and the terms its data
comes with.

## Disclaimers

- **Not investment advice.** Market Watch displays market data and raises alerts
  at levels **you** choose. Nothing in it is a recommendation to buy, sell or hold
  anything.
- **No trading.** It doesn't place orders or connect to a brokerage account. The
  optional Alpaca account it uses is a paper (practice) account, used only for
  market data.
- **No guarantee of accuracy or timeliness.** Prices can be delayed, incomplete,
  wrong or missing, and alerts can be late or missed (see below). Don't rely on
  Market Watch for time-critical or financial decisions.
- **Data terms.** Market data belongs to its providers and is used for personal,
  non-commercial purposes:
  - **Yahoo Finance** has no official public API. Market Watch uses an unofficial
    community library; automated access may conflict with Yahoo's terms of
    service.
  - **Alpaca**'s free plan entitles a paper account to IEX market data. Its full
    terms (Alpaca's Terms and Conditions) haven't been reviewed for this project.
  - Before any commercial or shared use, switch to a licensed data provider and
    review its terms.

## For users

| Limitation | What it means for you |
|---|---|
| **Closed page: once a minute, regular hours only** | Cloud version: with the page closed, the server checks alerts once a minute, 9:30–4:00 ET on weekdays, and sends them to devices with alerts on. Outside those hours, and in the local version, alerts are only checked while the page is open. There are no email or SMS alerts. |
| **Phone alerts need the Home Screen app** | iPhone (iOS 16.4+) delivers alerts only to Market Watch added to the Home Screen with alerts turned on. Delivery depends on Apple's push service and is usually seconds, but not guaranteed; Focus modes and notification settings can hold them back. |
| **Minute checks can miss quick moves** | A price that crosses your level and comes back between two server checks (and while no page is open) isn't seen. |
| **Hidden tab = paused** | While the tab is hidden or minimized, prices stop refreshing and alerts aren't checked. On return, the app refreshes at once and fires for any level crossed *at that moment*, but a price that crossed and came back while you were away is missed. |
| **Polling, not streaming** | Prices refresh every 15 seconds. A price that crosses your level and comes back within that window isn't seen. |
| **Near real-time at best** | Some exchanges' prices are delayed (often 15 min, shown as "delayed 15m"); the server's cache adds up to 10 seconds. |
| **Extended hours count** | The **Last** price and alerts include pre-market and after-hours trades, so an alert can fire outside regular hours, and the price can be outside the day's high/low. |
| **Backup prices are approximate** | During a Yahoo outage, prices come from Alpaca's single exchange (IEX): usually within cents, but thinly traded tickers can show an older trade. Indices, currencies, futures, crypto and non-US tickers aren't covered by the backup and keep their last Yahoo price. |
| **Syncing between devices** | Local version: everything lives in this browser only. Cloud version: watchlist, alerts and alert history are shared by all your browsers and devices; the sound setting stays per browser. A change saved on one device shows on others at their next refresh (up to 15 s). |
| **Delisted = unknown** | The data provider can't tell a delisted ticker from a typo; both show as "not found (invalid or delisted)". |
| **Sign-in** | The cloud app is limited to Google accounts the owner allows. |

## For developers and operators

| Limitation | Detail |
|---|---|
| **Unofficial primary source** | `yahoo-finance2` uses undocumented Yahoo endpoints that can change or break without notice; Yahoo rate-limits heavy use (HTTP 429), more often from cloud IP addresses. Failover to Alpaca covers US stocks and ETFs. |
| **Alpaca free plan** | Real-time from IEX only; full-market data only when ≥ 15 minutes old; 200 requests/minute; history from 2016; US stocks and ETFs only; volume includes extended hours (a few % above Yahoo's). |
| **Recording gaps can't be filled** | Each recorded minute is a live snapshot; a minute missed (redeploy, both sources failing, scheduler hiccup) stays missing. |
| **Regular session only, US hours** | The recorder runs on New York hours and records only quotes whose market is open. Non-US tickers are recorded only while their session overlaps 9:30–16:00 ET. |
| **One instance** | The once-per-minute guard is in memory, so Cloud Run must stay at `--max-instances 1`. Two instances briefly overlap during a redeploy; the `price_ticks_clean` view hides any duplicate. |
| **Accounts are basic** | Google accounts only. One admin list set by `ADMIN_EMAILS` (changing it needs a redeploy). Someone who was rejected can't ask again; an admin can still approve them on `/admin`. At most 50 unanswered requests. |
| **Recorder cap** | All approved users' tickers are recorded together, up to `MAX_RECORDED_SYMBOLS` (200). Beyond that, tickers later in alphabetical order aren't recorded and their alerts aren't checked by the server (a warning is logged). |
| **Recorded history starts 2026-12-21** | Until enough is recorded, longer chart ranges come from online sources. Online history is shown but not stored. |
| **Build-time settings** | The refresh interval is compiled into the web app (`VITE_REFRESH_INTERVAL_MS`). |
| **OAuth setup is manual** | The OAuth client's origins and redirect URI, and publishing the consent screen, are done once in the Cloud Console (README "Accounts"). |

## Assumptions

The original specification left several choices open. These were made:

| Topic | Assumption |
|---|---|
| Refresh / cache | Browser refresh every **15 s**; server cache **10 s**. |
| Positions | **Long and short**, chosen per ticker. |
| After an alert fires | **Fire once, then stay "triggered"** until re-armed manually. Stop and target are independent. |
| Which price triggers alerts | The most recent trade, **including** pre- and post-market. |
| Where alerts are evaluated | **In the browser** (client-side). |
| Users | Cloud: **Google sign-in with admin approval**, each user's data kept separate. Local: one user, no login. |
| Storage | Browser `localStorage` for watchlist, alerts, alert history (last 50) and the sound setting; BigQuery for the cloud watchlist and price recordings. |
| Stack | React 19 + TypeScript + Vite; Node 22+ + Express 5 + TypeScript; `yahoo-finance2` 4.0.6. |
| Hosting | Local, a single Docker container, or Google Cloud Run (`us-central1`). |
| Recording | One price per ticker per minute, regular session only, kept forever. |
| Market state | Yahoo `REGULAR` → open, `PRE`/`PREPRE` → pre-market, `POST`/`POSTPOST` → post-market, `CLOSED` → closed, else unknown. |
| Invalid vs unavailable | A ticker is "invalid" only when the provider answers without it; if the provider can't be reached, the app says it couldn't validate. |
| Staleness | Stale when the last good data is older than 2× the refresh interval, measured with the server's clock. |
| Notifications | Permission asked on the first **Save alerts** click, never on page load; a beep when OS notifications aren't available (can be turned off). |
| Toasts | Stay until dismissed, at most 5 on screen. |
| Backup source | Alpaca, used automatically only when Yahoo has an outage; back to Yahoo after 5 minutes. |
| Provider response shapes | Verified against library type definitions and live calls (Yahoo 2026-12-20, Alpaca 2026-12-22); every field treated as optional. Details at the top of each provider file. |
