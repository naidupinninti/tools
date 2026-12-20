import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { QuoteService } from "./quoteService.js";
import type { MarketDataProvider } from "./providers/types.js";
import { YahooProvider } from "./providers/yahoo.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootEnv = path.resolve(here, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config = loadConfig();

function createProvider(name: string): MarketDataProvider {
  switch (name) {
    case "yahoo":
      return new YahooProvider();
    default:
      throw new Error(`Unknown MARKET_DATA_PROVIDER "${name}". Available: yahoo`);
  }
}

const provider = createProvider(config.provider);
const service = new QuoteService(provider, config);
const app = createApp({
  service,
  providerName: provider.name,
  maxSymbols: config.maxSymbols,
  staticDir: path.resolve(here, "../../web/dist"),
});

app.listen(config.port, () => {
  console.log(`Market Watch API on http://localhost:${config.port} (provider: ${provider.name})`);
});
