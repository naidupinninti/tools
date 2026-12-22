/**
 * Web Push to the user's devices (iPhone Home Screen app, desktop browsers).
 *
 * Protocol details (Apple's "Sending web push notifications in web apps and
 * browsers", checked 2026-12-22; same standard as other browsers):
 *  - messages are signed with a VAPID key pair; the JWT `sub` must be a URL or
 *    a mailto: address (Apple rejects anything else with BadJwtToken);
 *  - payload ≤ 4 KB; TTL must be positive; urgency very-low|low|normal|high;
 *  - every push MUST make the service worker show a visible notification, or
 *    Safari revokes the permission (web/public/sw.js always does);
 *  - 404/410 from the push service means the subscription is gone: delete it.
 * The `web-push` library handles encryption and VAPID signing.
 */
import { sendNotification, type PushSubscription, type RequestOptions } from "web-push";
import { describeAlert, type AlertEvent, type AlertNotifier } from "../alerts/types.js";

export interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent: string | null;
  createdAt: string; // ISO
}

export interface SubscriptionStore {
  list(): Promise<StoredSubscription[]>;
  save(sub: StoredSubscription): Promise<void>;
  delete(endpoint: string): Promise<void>;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  /** https://… or mailto:… */
  subject: string;
}

export type PushSender = (sub: PushSubscription, payload: string, options: RequestOptions) => Promise<{ statusCode: number }>;

export interface PushPayload {
  title: string;
  body: string;
  /** Same tag replaces an earlier notification instead of stacking. */
  tag: string;
  url: string;
}

export interface SendSummary {
  sent: number;
  removed: number;
  failed: number;
}

const TTL_SECONDS = 3600; // an alert older than an hour isn't worth delivering

/** Throws a message for the API when a subscription body is malformed. */
export function parseSubscription(raw: unknown): { endpoint: string; keys: { p256dh: string; auth: string } } {
  const s = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof s?.endpoint === "string" ? s.endpoint : "";
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error("Subscription endpoint must be a URL");
  }
  if (url.protocol !== "https:" || endpoint.length > 1000) throw new Error("Subscription endpoint must be an https URL");
  const { p256dh, auth } = s?.keys ?? {};
  const b64url = /^[A-Za-z0-9_-]{8,200}={0,2}$/;
  if (typeof p256dh !== "string" || typeof auth !== "string" || !b64url.test(p256dh) || !b64url.test(auth)) {
    throw new Error("Subscription keys are missing or malformed");
  }
  return { endpoint, keys: { p256dh, auth } };
}

export class PushService implements AlertNotifier {
  private subs: Map<string, StoredSubscription> | null = null;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly store: SubscriptionStore,
    private readonly vapid: VapidConfig,
    private readonly sender: PushSender = sendNotification as unknown as PushSender,
    private readonly log: (msg: string, err?: unknown) => void = (m, e) => console.error(m, e ?? ""),
    private readonly now: () => Date = () => new Date(),
  ) {}

  get publicKey(): string {
    return this.vapid.publicKey;
  }

  private async all(): Promise<Map<string, StoredSubscription>> {
    this.loading ??= this.store
      .list()
      .then((list) => {
        this.subs = new Map(list.map((s) => [s.endpoint, s]));
      })
      .catch((err) => {
        this.loading = null;
        throw err;
      });
    await this.loading;
    return this.subs!;
  }

  async subscribe(raw: unknown, userAgent: string | null): Promise<void> {
    const parsed = parseSubscription(raw);
    const subs = await this.all();
    const sub: StoredSubscription = { ...parsed, userAgent: userAgent?.slice(0, 300) ?? null, createdAt: this.now().toISOString() };
    subs.set(sub.endpoint, sub);
    await this.store.save(sub);
  }

  async unsubscribe(endpoint: string): Promise<void> {
    const subs = await this.all();
    subs.delete(endpoint);
    await this.store.delete(endpoint);
  }

  async isSubscribed(endpoint: string): Promise<boolean> {
    return (await this.all()).has(endpoint);
  }

  async notify(event: AlertEvent): Promise<void> {
    const { title, body } = describeAlert(event);
    const summary = await this.send({ title, body, tag: event.id, url: "/" });
    console.log(JSON.stringify({ severity: "INFO", message: "push", symbol: event.symbol, kind: event.kind, origin: event.origin, ...summary }));
  }

  /** Sends to every device, or only to `endpoint` (the "test" button). */
  async send(payload: PushPayload, endpoint?: string): Promise<SendSummary> {
    const subs = await this.all();
    const targets = [...subs.values()].filter((s) => !endpoint || s.endpoint === endpoint);
    const summary: SendSummary = { sent: 0, removed: 0, failed: 0 };
    const body = JSON.stringify(payload);
    await Promise.all(
      targets.map(async (s) => {
        try {
          await this.sender({ endpoint: s.endpoint, keys: s.keys }, body, {
            vapidDetails: this.vapid,
            TTL: TTL_SECONDS,
            urgency: "high",
          });
          summary.sent++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            // The device unsubscribed or the app was removed from the Home Screen.
            subs.delete(s.endpoint);
            await this.store.delete(s.endpoint).catch((e) => this.log("push: delete failed", e));
            summary.removed++;
          } else {
            summary.failed++;
            this.log(`push: send failed (${status ?? "network"}) to ${new URL(s.endpoint).host}`, (err as Error).message);
          }
        }
      }),
    );
    return summary;
  }
}
