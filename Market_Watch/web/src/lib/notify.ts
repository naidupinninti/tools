/**
 * Browser notifications with graceful fallback. Permission is requested only
 * when the user first sets up an alert (never on page load).
 */
import type { AlertEvent } from "./types";
import { formatPrice } from "./format";

export type NotifyPermission = NotificationPermission | "unsupported";

export function notificationPermission(): NotifyPermission {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

/** Call from a click handler (user gesture). No-op unless permission is still "default". */
export async function requestPermissionIfNeeded(): Promise<NotifyPermission> {
  const p = notificationPermission();
  if (p !== "default") return p;
  try {
    return await Notification.requestPermission();
  } catch {
    return notificationPermission();
  }
}

export function describeEvent(e: AlertEvent): { title: string; body: string } {
  const what = e.kind === "stop" ? "STOP" : "TARGET";
  const time = new Date(e.at).toLocaleTimeString();
  return {
    title: `${e.symbol} ${what} hit`,
    body: `${e.side.toUpperCase()} ${what} ${formatPrice(e.level)} · price ${formatPrice(e.price)} at ${time}`,
  };
}

/** Shows an OS notification if permitted. Returns false if it couldn't. */
export function showBrowserNotification(e: AlertEvent): boolean {
  if (notificationPermission() !== "granted") return false;
  try {
    const { title, body } = describeEvent(e);
    new Notification(title, { body, tag: e.id }); // tag de-duplicates at the OS level too
    return true;
  } catch {
    return false;
  }
}

let audio: AudioContext | null = null;
export function playBeep() {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.4);
  } catch {
    /* audio unavailable */
  }
}
