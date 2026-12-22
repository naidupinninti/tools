/**
 * Server-side stop/target alerts (cloud mode). The rules are the SAME as the
 * browser's (web/src/lib/triggers.ts); both are tested against one table of
 * cases so they can't drift apart.
 */
export type Side = "long" | "short";
export type LevelKind = "stop" | "target";
/** armed: watching · triggered: fired, won't fire again until re-armed · disarmed: paused by the user */
export type LevelState = "armed" | "triggered" | "disarmed";

export interface Level {
  value: number;
  state: LevelState;
}

/** The alert levels for one ticker. */
export interface AlertItem {
  symbol: string;
  side: Side;
  stop: Level | null;
  target: Level | null;
  updatedAt: string; // ISO
}

export interface AlertEvent {
  id: string;
  symbol: string;
  side: Side;
  kind: LevelKind;
  level: number;
  price: number;
  at: string; // ISO
  /** Who noticed the crossing first: the open browser (every 15 s) or the server (every minute). */
  origin: "browser" | "server";
}

/** Persistence for alerts and their history. Implemented on BigQuery. */
export interface AlertStore {
  loadAlerts(): Promise<AlertItem[]>;
  saveAlert(item: AlertItem): Promise<void>;
  deleteAlerts(symbols: string[]): Promise<void>;
  appendEvent(event: AlertEvent): Promise<void>;
  recentEvents(limit: number): Promise<AlertEvent[]>;
  clearEvents(): Promise<void>;
}

/** Something that tells the user about a fired alert (Web Push). */
export interface AlertNotifier {
  notify(event: AlertEvent): Promise<void>;
}

/** Same rule as the browser: equality counts as hit. */
export function isLevelHit(side: Side, kind: LevelKind, level: number, price: number): boolean {
  if (side === "long") return kind === "stop" ? price <= level : price >= level;
  return kind === "stop" ? price >= level : price <= level;
}

/** Title/body shown in notifications (matches the browser's wording). */
export function describeAlert(e: AlertEvent, timeZone = "America/New_York"): { title: string; body: string } {
  const what = e.kind === "stop" ? "STOP" : "TARGET";
  const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const time = new Date(e.at).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit", second: "2-digit" });
  return {
    title: `${e.symbol} ${what} hit`,
    body: `${e.side.toUpperCase()} ${what} ${fmt(e.level)} · price ${fmt(e.price)} at ${time} ET`,
  };
}
