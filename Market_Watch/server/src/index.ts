import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { QuoteService } from "./quoteService.js";
import type { MarketDataProvider } from "./providers/types.js";
import { YahooProvider } from "./providers/yahoo.js";
import { AlpacaProvider } from "./providers/alpaca.js";
import { FailoverProvider } from "./providers/failover.js";
import { createGuardedRecorder } from "./recorder.js";
import { HistoryService } from "./history/historyService.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(here, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config = loadConfig();

function createProvider(name: string): MarketDataProvider {
  switch (name) {
    case "yahoo":
      return new YahooProvider();
    case "alpaca": {
      const keyId = process.env.ALPACA_API_KEY_ID;
      const secretKey = process.env.ALPACA_API_SECRET_KEY;
      if (!keyId || !secretKey) throw new Error("Alpaca needs ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY");
      return new AlpacaProvider({
        keyId,
        secretKey,
        dataUrl: process.env.ALPACA_DATA_URL || undefined,
        tradingUrl: process.env.ALPACA_TRADING_URL || undefined,
      });
    }
    default:
      throw new Error(`Unknown provider "${name}". Available: yahoo, alpaca`);
  }
}

const primary = createProvider(config.provider);
const provider: MarketDataProvider = config.backup
  ? new FailoverProvider(primary, createProvider(config.backup))
  : primary;
// WATCHLIST_STORE=bigquery syncs the watchlist to BigQuery; RECORDER_ENABLED=1
// also exposes POST /internal/record for Cloud Scheduler (1 tick per minute).
const stores = process.env.WATCHLIST_STORE === "bigquery" ? (await import("./gcp.js")).createBigQueryStores() : undefined;
const watchlistStore = stores?.watchlist;
const recorder =
  stores && process.env.RECORDER_ENABLED === "1"
    ? createGuardedRecorder({ watchlist: stores.watchlist, ticks: stores.ticks, provider })
    : undefined;
const service = new QuoteService(provider, config);
// Recorded history comes from BigQuery when enabled; otherwise (and for ranges
// BigQuery doesn't fully cover) it's fetched online from the provider.
const history = new HistoryService({ provider, store: stores?.history });
const app = createApp({
  service,
  providerName: provider.name,
  maxSymbols: config.maxSymbols,
  staticDir: path.resolve(here, "../../web/dist"),
  watchlistStore,
  recorder,
  history,
});

app.listen(config.port, () => {
  console.log(`Market Watch API on http://localhost:${config.port} (provider: ${primary.name}${config.backup ? `, backup: ${config.backup}` : ""}, watchlist sync: ${watchlistStore ? "bigquery" : "off"}, recorder: ${recorder ? "on" : "off"})`);
});
