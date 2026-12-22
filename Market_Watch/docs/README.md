# Market Watch: documentation

Market Watch is a stock watchlist that runs in your browser. It shows near
real-time prices for your tickers, raises an alert when a price crosses a stop or
target you set, records one price per ticker per minute to BigQuery, and charts
price history from 1 day to all time.

> **Not investment advice.** Market Watch only displays market data and raises
> alerts. It does not place trades, connect to a brokerage, or recommend anything.

## Which page do I need?

| I want to… | Read |
|---|---|
| Use the app: add tickers, set alerts, read the chart | [User guide](user-guide.md) |
| Understand how the pieces fit together | [Architecture](architecture.md) |
| Understand *why* it behaves the way it does (caching, failover, alert rules, recording, history) | [How it works](how-it-works.md) |
| Run it, change it, test it, deploy it, or debug a problem | [Developer guide](developer-guide.md) |
| Know what it can't do, what was assumed, and the disclaimers | [Limitations, assumptions and disclaimers](limitations.md) |

The project [README](../README.md) is the quick start (install, run, environment
variables, deployment scripts).

## Market Watch in one minute

```mermaid
flowchart LR
  U[You, in a browser] -->|watchlist, alerts| App[Market Watch web app]
  App -->|every 15 s| API[Market Watch server]
  API -->|prices| Y[(Yahoo Finance)]
  API -.->|only if Yahoo fails| A[(Alpaca)]
  SCH[Cloud Scheduler, every minute] --> API
  API -->|1 price per ticker per minute| BQ[(BigQuery)]
  App -->|price chart| API
  API -->|recorded history| BQ
```

- **Prices** come from Yahoo Finance through the server, because browsers can't
  call Yahoo directly. If Yahoo fails, the server switches to Alpaca by itself.
- **Alerts** (stop and target, for long or short positions) are checked in your
  browser after every refresh. Each one fires once, as an on-screen message plus
  a browser notification, then waits until you re-arm it.
- **Recording** (cloud version only): every minute of the regular trading session,
  the server saves the price of every ticker in the watchlist to BigQuery. The
  data is kept forever.
- **History chart**: click a ticker to see 1D, 5D, 1M, 6M, YTD, 1Y, 5Y or Max.
  It uses the recorded BigQuery data when that covers the whole range, and fetches
  history online otherwise.

## Where it runs

| | Local (your computer) | Cloud (Google Cloud project `market-watch-fr299`) |
|---|---|---|
| Open it at | http://localhost:5173 (dev) or :8787 | The Cloud Run link, after Google sign-in |
| Watchlist and alerts | This browser only | This browser; the watchlist (not alerts) is also copied to BigQuery |
| Per-minute recording | No | Yes |
| History chart | Online data only | Recorded data when complete, else online |
| Backup source (Alpaca) | If keys are in `.env` | Yes (keys in Secret Manager) |
