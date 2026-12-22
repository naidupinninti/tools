/** Entry point for the Cloud Run job (triggered every minute by Cloud Scheduler). */
import { createBigQueryStores } from "./gcp.js";
import { YahooProvider } from "./providers/yahoo.js";
import { recordedSymbols, recordOnce } from "./recorder.js";

const { watchlist, ticks } = createBigQueryStores();

try {
  // Every user's tickers (this manual run doesn't check who still has access).
  const symbols = async () => recordedSymbols(await watchlist.listAll(), () => true, Number(process.env.MAX_RECORDED_SYMBOLS) || 200).symbols;
  const result = await recordOnce({ symbols, ticks, provider: new YahooProvider() });
  // Structured log line -> Cloud Logging jsonPayload.
  console.log(JSON.stringify({ severity: result.status === "recorded" && result.missing.length ? "WARNING" : "INFO", message: "record", ...result }));
} catch (err) {
  console.error(JSON.stringify({ severity: "ERROR", message: "record failed", error: err instanceof Error ? err.message : String(err) }));
  process.exitCode = 1;
}
