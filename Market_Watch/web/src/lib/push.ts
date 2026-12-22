/**
 * Web Push on this device (iPhone Home Screen app, desktop browsers).
 *
 * iPhone rules (Apple, iOS 16.4+): push works only in a web app opened from the
 * Home Screen, and the subscribe call must happen directly in a tap handler.
 */

export type PushSupport = "supported" | "ios-needs-home-screen" | "unsupported";

export function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac but has touch.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupport(): PushSupport {
  const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (ok) return "supported";
  return isIos() && !isStandalone() ? "ios-needs-home-screen" : "unsupported";
}

let registration: Promise<ServiceWorkerRegistration> | null = null;

/** Registers /sw.js once (called at start-up so it's ready before any tap). */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration> | null {
  if (!("serviceWorker" in navigator)) return null;
  registration ??= navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return registration;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = registerServiceWorker();
  if (!reg) return null;
  return (await reg).pushManager.getSubscription();
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Must be called from a click/tap handler. Asks permission and subscribes. */
export async function subscribe(publicKey: string): Promise<PushSubscription> {
  const reg = registerServiceWorker();
  if (!reg) throw new Error("This browser can't receive push notifications");
  const r = await reg;
  // On iPhone this call itself shows the "Allow notifications" prompt.
  return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
}
