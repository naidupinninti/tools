# User guide

This page is for people **using** Market Watch. No technical knowledge is needed.

> **Not investment advice.** Market Watch shows prices and raises alerts you set
> yourself. It never places trades. Prices can be delayed, incomplete or wrong;
> see [Limitations](limitations.md).

## 1. Opening the app

**Cloud version (recommended).** Open the Market Watch link you were given (a
`…run.app` address) and click **Sign in with Google**.

- **First time?** You'll see a short **Request access** form: enter your name and
  why you'd like access. The owner gets an email, and you get one when your
  request is approved. Then open the link again and sign in.
- **Waiting** or **declined**: the page says so. Use *Use a different account* to
  try another Google account.
- **Sign out** is at the top right. Signing out also turns off alerts on that
  device, so whoever uses it next doesn't get your notifications.

Everyone has their **own** watchlist, alerts and alert history; nobody else sees
yours. The owner can remove access at any time.

**Owner only:** **Access requests** (top right, or `/admin`) lists who asked for
access, with **Approve** / **Reject**, and **Remove access** for approved people.
A red number next to the link, and in the tab title ("(2) Market Watch"), shows
how many are waiting; it updates every minute while the app is open. If alerts
are turned on for a device, a new request also arrives there as a notification;
tapping it opens the list.

**On your own computer.** If someone set it up for you, start it with
`npm run dev` in the `Market_Watch` folder and open http://localhost:5173. See
the [developer guide](developer-guide.md#run-it-locally) for setup.

The local and cloud versions keep **separate** watchlists and alerts. Locally
they're stored in your browser; in the cloud version your alerts are also stored
on the server (see [§9](#9-your-data)).

**On iPhone (cloud version).** Market Watch works as a Home Screen app with
alerts that reach your phone while the app is closed. See
[§10](#10-on-iphone-home-screen-app-and-phone-alerts).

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

> **Important, local version:** alerts work **only while the Market Watch page is
> open**, and are only checked while the tab is visible.
>
> **Cloud version:** the server also checks your alerts **once a minute during
> regular market hours (9:30–4:00 ET, weekdays)**, with or without the page
> open, and sends a notification to every device where you turned alerts on
> (§10). Outside those hours, only an open page checks them. A price that
> crosses your level and comes back within a minute can be missed. See
> [Limitations](limitations.md#for-users).

Each crossing alerts **once**, even if both the page and the server see it: the
first to report it wins, and the other is told it already fired.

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
| No alert on the iPhone | Alerts not turned on for this phone, notifications blocked in iOS Settings, outside 9:30–4:00 ET, or Market Watch was removed from the Home Screen (that turns alerts off). | See [§10](#10-on-iphone-home-screen-app-and-phone-alerts); use **Send test notification**. |
| **⚠ Couldn't reach cloud alerts** / **Couldn't save the alert to the cloud** | The page couldn't talk to the server's alert store, so phone alerts may not match the page. | Wait for the next refresh; save the alert again if the warning stays. |
| ☁ **Cloud watchlist sync failed** | The cloud version couldn't save your watchlist, so the minute recorder may use an older list. | Change the watchlist again (e.g. reorder) to retry, or tell the owner. |

## 9. Your data

- Your **watchlist, alerts, alert history and sound setting** are stored in this
  browser only. They don't follow you to another browser or device, and they're
  lost if you clear the site's data.
- In the cloud version, the browser keeps a separate copy for each signed-in
  account, so people sharing a device don't see each other's lists.
- In the cloud version, your **watchlist** (symbols and names) is also saved to
  the cloud under your account, so the per-minute recorder knows which tickers
  to record. Recorded price history is shared by everyone. Opening
  the cloud app in a new, empty browser loads that saved watchlist.
- In the cloud version, your **alerts and alert history** are stored on the
  server too, so every browser and your iPhone show the same levels and states.
  The first time you open the updated cloud app, alerts saved in that browser
  are uploaded (only if the server has none yet).
- For each device with alerts turned on, the server keeps the **push address**
  that the browser or Apple gives it, linked to your account. Turning alerts off,
  or signing out, deletes it.
- The owner can see your name, email and the reason you gave when you asked for
  access.

## 10. On iPhone: Home Screen app and phone alerts

Needs **iOS 16.4 or later** and the **cloud version**.

**Install it**

1. Open the Market Watch link in **Safari** and sign in with Google.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open Market Watch from the new icon. It opens full-screen, without Safari's
   address bar. You may need to **sign in with Google once more**: the Home
   Screen app keeps its own sign-in, separate from Safari.

On a phone, each ticker shows as a card: price and change at the top, then
market state, last trade, day range, volume, alerts, and the buttons.

**Turn on phone alerts**

1. In the Home Screen app, tap **Turn on alerts on this device**.
2. Choose **Allow** when iOS asks about notifications.
3. Tap **Send test notification**. A "Market Watch" notification should arrive
   within a few seconds. Lock the phone and try again to check it arrives there too.

From then on, every stop or target hit is sent to the phone, even when the app is
closed or the phone is locked. Tapping the notification opens Market Watch.

**Good to know**

- In Safari (not the Home Screen app), the page shows how to add it to the Home
  Screen instead of the button. iPhone only allows phone alerts from Home
  Screen apps.
- The server checks **once a minute, 9:30–4:00 ET on weekdays**, so a phone alert
  can arrive up to about a minute after the crossing, plus Apple's delivery time.
- **Removing** the app from the Home Screen, or tapping **Turn off**, stops alerts
  to that phone.
- **Blocked by mistake?** iPhone **Settings → Notifications → Market Watch →
  Allow Notifications**.
- You can turn alerts on in a desktop browser the same way, for notifications
  while its tab is closed (the browser itself must be running).

