/** Entry point for the Cloud Run job (triggered every minute by Cloud Scheduler). */
import { createBigQueryStores } from "./gcp.js";
import { YahooProvider } from "./providers/yahoo.js";
import { recordOnce } from "./recorder.js";

const { watchlist, ticks } = createBigQueryStores();

try {
  const result = await recordOnce({ watchlist, ticks, provider: new YahooProvider() });
  // Structured log line -> Cloud Logging jsonPayload.
  console.log(JSON.stringify({ severity: result.status === "recorded" && result.missing.length ? "WARNING" : "INFO", message: "record", ...result }));
} catch (err) {
  console.error(JSON.stringify({ severity: "ERROR", message: "record failed", error: err instanceof Error ? err.message : String(err) }));
  process.exitCode = 1;
}
