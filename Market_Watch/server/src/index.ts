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
import { createGuardedRecorder, recordedSymbols } from "./recorder.js";
import { HistoryService } from "./history/historyService.js";
import { AlertService } from "./alerts/alertService.js";
import { accessRequestPayload, PushService } from "./push/pushService.js";
import { MemoryUserStore, UserRegistry } from "./auth/users.js";
import { createGoogleVerifier, createSchedulerVerifier } from "./auth/google.js";
import type { AuthOptions } from "./auth/routes.js";
import { createSmtpSender, Mailer } from "./mail/mailer.js";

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
// Web Push needs a VAPID key pair (Secret Manager in the cloud) and a subject
// (the service's https URL). Without them, alerts still work in the browser.
const vapid =
  process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT
    ? { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT }
    : undefined;
const push = stores && vapid ? new PushService(stores.subscriptions, vapid) : undefined;
// Cloud alerts: stored in BigQuery, checked each recorder minute, pushed to devices.
const alerts = stores ? new AlertService({ store: stores.alerts, notifier: push }) : undefined;

// AUTH_MODE=google: Google sign-in, and an admin approves who may use the app
// (each user then has their own watchlist, alerts and devices).
// Otherwise (local runs) there are no accounts: everyone is LOCAL_USER_EMAIL.
const auth = process.env.AUTH_MODE === "google" ? createAuth() : undefined;
const localUserEmail = (process.env.LOCAL_USER_EMAIL || "local").trim().toLowerCase();

function createAuth(): AuthOptions {
  const required = (name: string) => {
    const v = process.env[name]?.trim();
    if (!v) throw new Error(`AUTH_MODE=google needs ${name}`);
    return v;
  };
  const googleClientId = required("GOOGLE_CLIENT_ID");
  const sessionSecret = required("SESSION_SECRET");
  if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const admins = required("ADMIN_EMAILS").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!stores) console.warn("AUTH_MODE=google without BigQuery: the user list is kept in memory and lost on restart");
  const registry = new UserRegistry(stores?.users ?? new MemoryUserStore(), admins);
  const smtpUser = process.env.SMTP_USERNAME?.trim();
  const smtpPass = process.env.SMTP_PASSWORD?.trim();
  const mailer = new Mailer({
    admins,
    sender:
      smtpUser && smtpPass
        ? createSmtpSender({ host: process.env.SMTP_HOST || "smtp.gmail.com", port: Number(process.env.SMTP_PORT) || 587, username: smtpUser, password: smtpPass })
        : null,
  });
  if (!mailer.configured) console.warn("SMTP_USERNAME/SMTP_PASSWORD not set: access-request emails are skipped");
  const audience = process.env.SCHEDULER_AUDIENCE?.trim();
  const schedulerSa = process.env.SCHEDULER_SA_EMAIL?.trim();
  if (!audience || !schedulerSa) console.warn("SCHEDULER_AUDIENCE/SCHEDULER_SA_EMAIL not set: POST /internal/record refuses every call");
  return {
    googleClientId,
    sessionSecret,
    registry,
    mailer,
    verifyGoogle: createGoogleVerifier(googleClientId),
    verifyScheduler: audience && schedulerSa ? createSchedulerVerifier(audience, schedulerSa) : async () => false,
    publicBaseUrl: process.env.PUBLIC_BASE_URL?.trim() || undefined,
    // Also tell the admins on their phones/desktops (devices with alerts turned on).
    onAccessRequest: push
      ? async (record) => {
          const payload = accessRequestPayload(record);
          const sent = await Promise.all(admins.map((userId) => push.send(payload, { userId })));
          console.log(JSON.stringify({ severity: "INFO", message: "access request push", sent: sent.reduce((n, s) => n + s.sent, 0) }));
        }
      : undefined,
  };
}

/** Who may use the app right now (all ids when there are no accounts). */
const allowedUsers = async (): Promise<(userId: string) => boolean> => {
  if (!auth) return () => true;
  const allowed = await auth.registry.allowedEmails();
  return (userId) => allowed.has(userId);
};
const maxRecorded = Number(process.env.MAX_RECORDED_SYMBOLS) || 200;

const recorder =
  stores && process.env.RECORDER_ENABLED === "1"
    ? createGuardedRecorder({
        symbols: async () => {
          const { symbols, dropped } = recordedSymbols(await stores.watchlist.listAll(), await allowedUsers(), maxRecorded);
          if (dropped) console.warn(JSON.stringify({ severity: "WARNING", message: "recorder: too many tickers", recorded: symbols.length, dropped }));
          return symbols;
        },
        ticks: stores.ticks,
        provider,
        onOpenQuotes: alerts ? async (quotes) => (await alerts.evaluate(quotes, await allowedUsers())).length : undefined,
      })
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
  auth,
  localUserEmail,
  recorder,
  history,
  alerts,
  push,
});

app.listen(config.port, () => {
  console.log(`Market Watch API on http://localhost:${config.port} (provider: ${primary.name}${config.backup ? `, backup: ${config.backup}` : ""}, watchlist sync: ${watchlistStore ? "bigquery" : "off"}, recorder: ${recorder ? "on" : "off"}, cloud alerts: ${alerts ? "on" : "off"}, push: ${push ? "on" : "off"}, sign-in: ${auth ? "google" : "off"})`);
});
