# User guide

This page is for people **using** Market Watch. No technical knowledge is needed.

> **Not investment advice.** Market Watch shows prices and raises alerts you set
> yourself. It never places trades. Prices can be delayed, incomplete or wrong;
> see [Limitations](limitations.md).

## 1. Opening the app

**Cloud version (recommended).** Open the Market Watch link you were given (a
`…run.app` address) and sign in with your Google account. Only accounts the owner
has allowed can get in; anyone else sees a Google sign-in or "access denied" page.

**On your own computer.** If someone set it up for you, start it with
`npm run dev` in the `Market_Watch` folder and open http://localhost:5173. See
the [developer guide](developer-guide.md#run-it-locally) for setup.

The local and cloud versions keep **separate** watchlists and alerts: each one is
stored in the browser you use.

## 2. The screen at a glance

| Area | What it shows |
|---|---|
| **Header, top right** | A green **● Live · updated 2:31:05 PM** pill when prices are fresh, or an orange **⚠ Data stale** pill when they aren't (see [§8](#8-when-something-looks-wrong)). Below it: how often prices refresh, the cloud sync status, and, during a Yahoo outage, the backup-source note. |
| **Add tickers** | The box where you type ticker symbols. |
| **Watchlist** | One row per ticker, with prices and your alerts. |
| **Price chart** | Opens under the watchlist when you click a ticker. |
| **Alert history** | The last 50 alerts that fired. |

## 3. Adding, removing and reordering tickers

1. Type one or more symbols in **Add tickers**, separated by commas or spaces,
   for example `AAPL, MSFT TSLA`. Lower case is fine.
2. Press **Enter** or click **Add**.

Each symbol is checked before it's added:

| Message | Meaning | What to do |
|---|---|---|
| **Added AAPL, MSFT** | Valid and added. | — |
| `ZZZZ: not found (invalid or delisted)` | The data provider doesn't know this symbol, or it no longer trades. | Check the spelling. The rejected symbols stay in the box so you can fix them. |
| `XYZ: not a valid ticker format` | Contains characters a ticker can't have. | Fix the typo. |
| `AAPL: already in your watchlist` | Duplicate. | — |
| `Could not validate symbols right now…` | The data provider couldn't be reached. The symbol is **not** being called invalid. | Try again in a minute. |

**Symbol formats that work:** US stocks and ETFs (`AAPL`, `SPY`), share classes
(`BRK-B`), indices (`^GSPC`), non-US listings (`SHOP.TO`), currencies
(`EURUSD=X`), futures (`ES=F`) and crypto (`BTC-USD`), using Yahoo Finance's
spelling.

- **Reorder:** use the **↑** and **↓** buttons on a row.
- **Remove:** click **✕**. Its alerts are removed with it.

## 4. Reading a row

| Column | Meaning |
|---|---|
| **Symbol** | The ticker, the company name underneath, and 📈 to open the chart. |
| **Last** | The most recent trade price, **including pre-market and after-hours trades**. The row briefly flashes green when the price rises and red when it falls. |
| **Change / % Change** | Difference from the previous trading day's close, with ▲ / ▼ / ▬ so you don't have to rely on colour. |
| **Day high / low** | The regular session's range. An after-hours price can be outside it. |
| **Volume** | Shares traded today, e.g. `39.07M`. |
| **Market** | **Pre-market**, **Open**, **Post-market** or **Closed**. "delayed 15m" underneath means that exchange's prices are 15 minutes old. |
| **Last trade** | When the price in **Last** was traded. |
| **Alerts** | Your stop and target, if any, with their state (see below). |

Prices refresh every **15 seconds** while the tab is visible. When you switch to
another tab or minimize the window, refreshing **pauses**, and it resumes
immediately when you come back.

## 5. Setting stop and target alerts

1. Click **Alerts** on the row.
2. Choose **Long** (you profit when the price rises) or **Short** (you profit when
   it falls).
3. Enter a **Stop**, a **Target**, or both. Leave a box empty for no alert.
4. Click **Save alerts**. The first time, your browser asks whether Market Watch
   may show notifications; choose **Allow** for desktop alerts.

When an alert fires:

| Position | Stop fires when | Target fires when |
|---|---|---|
| **Long** | price **≤** stop | price **≥** target |
| **Short** | price **≥** stop | price **≤** target |

The price checked is the **Last** price, including pre-market and after-hours.

**Checks when you save:**

- **Errors (can't save):** for a long position the stop must be below the target;
  for a short position, above it. Levels must be positive numbers.
- **Warnings (saved anyway):** if a level is already crossed at the current price,
  you're told it "will fire on the next check". It fires immediately.

### Alert states

| Badge | Meaning | Button |
|---|---|---|
| **● Armed** | Watching the price. | **Disarm** pauses it. |
| **✔ Triggered** | Fired once. It will **not** fire again, even if the price keeps crossing back and forth. | **Re-arm** starts watching again. |
| **○ Disarmed** | Paused by you. | **Re-arm** starts watching again. |

Stop and target are independent: the target can still fire after the stop has.

## 6. What happens when an alert fires

You get, at the same moment:

1. **An on-screen message** (⛔ for a stop, 🎯 for a target), for example
   "AAPL TARGET hit — LONG TARGET 342.00 · price 342.15 at 2:31:05 PM". It stays
   until you click **Dismiss**, so you won't miss it if you were away.
2. **A desktop notification** with the same text, if you allowed notifications.
3. **A beep**, only if the desktop notification couldn't be shown (permission
   denied or unsupported) and **Sound when notifications are unavailable** is
   ticked.
4. **A line in Alert history** with the time, symbol, level, level value and the
   price at trigger. The last 50 are kept; **Clear** empties the list.

> **Important:** alerts work **only while the Market Watch page is open**, and are
> only checked while the tab is visible. Nothing runs on your phone or by email.
> If the price crosses your level and comes back while the tab is hidden or
> closed, you won't be alerted. See [Limitations](limitations.md#for-users).

**Turned notifications off by mistake?** Click the padlock or site-settings icon
next to the address bar, set **Notifications** to **Allow**, and reload the page.

## 7. The price chart

Click a ticker's symbol (📈) to open its chart; click it again, or **Close**, to
hide it.

- **Ranges:** **1D · 5D · 1M · 6M · YTD · 1Y · 5Y · Max**. 1D shows the latest
  trading day (the last one when the market is closed), like Google.
- The header shows the latest price and the change over the range. For 1D the
  change is measured from the previous close, shown as a dotted line.
- **Hover** over the chart, or use the keyboard, to read the price at any point.
- **Keyboard:** in the range tabs, **←/→**, **Home** and **End** switch ranges.
  On the chart, **←/→** move one point (**Shift** for bigger steps), **Home** and
  **End** jump to the first and last point, and **Esc** clears the readout.
- **Where the data came from** is written under the chart:
  - **Recorded snapshots (BigQuery)**: Market Watch's own per-minute recording,
    used when it covers the whole range (cloud version only);
  - **Yahoo Finance (online, not stored)**: fetched on demand, with a note saying
    why the recorded data wasn't used;
  - **Alpaca (backup)**: during a Yahoo outage.
- 1D and 5D refresh every minute while open.

## 8. When something looks wrong

| You see | What it means | What to do |
|---|---|---|
| **⚠ Data stale** | No fresh prices for more than 30 seconds (two refreshes). Usually your internet connection or the data provider. | Wait. The app keeps retrying and recovers by itself when the connection comes back. Alerts are checked again on the first fresh prices. |
| **Data provider problem: … Retrying in 8s** | The data provider is failing and the server is backing off. | Wait; it retries automatically. |
| **⚠ Yahoo Finance isn't responding — showing backup prices from Alpaca** | Yahoo is down, so a backup source is used. Prices come from one exchange (IEX) and may differ by a few cents. Indices, currencies, crypto and non-US tickers keep their last Yahoo price. | Nothing. It switches back to Yahoo by itself. |
| **No data: symbol not found by the provider** | The ticker no longer exists (renamed or delisted). | Remove it and add its new symbol. |
| **Waiting for data…** | The first prices haven't arrived yet. | Wait a few seconds. |
| No desktop notification | Notifications blocked, the tab was hidden, or the page was closed. | See [§6](#6-what-happens-when-an-alert-fires). |
| ☁ **Cloud watchlist sync failed** | The cloud version couldn't save your watchlist, so the minute recorder may use an older list. | Change the watchlist again (e.g. reorder) to retry, or tell the owner. |

## 9. Your data

- Your **watchlist, alerts, alert history and sound setting** are stored in this
  browser only. They don't follow you to another browser or device, and they're
  lost if you clear the site's data.
- In the cloud version, the **watchlist** (symbols and names only, not your
  alerts) is also saved to the cloud, so the per-minute recorder knows which
  tickers to record. Opening the cloud app in a new, empty browser loads that
  saved watchlist.
