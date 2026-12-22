/**
 * "Sign in with Google" (Google Identity Services). The button gives us an ID
 * token, which the server verifies and turns into a session cookie.
 *
 * In the iPhone Home Screen app, Google's popup doesn't reliably return to the
 * app, so there the button uses Google's redirect flow instead: Google posts
 * the token to /auth/google/callback, which signs in and comes back to "/".
 */
import { isIos, isStandalone } from "./push";

interface GoogleId {
  initialize(cfg: Record<string, unknown>): void;
  renderButton(el: HTMLElement, opts: Record<string, unknown>): void;
  disableAutoSelect(): void;
}
declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } };
  }
}

const SCRIPT = "https://accounts.google.com/gsi/client";
let loading: Promise<GoogleId> | null = null;

function load(): Promise<GoogleId> {
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => (window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error("Google sign-in didn't load")));
    s.onerror = () => reject(new Error("Couldn't reach Google sign-in. Check your connection and try again."));
    document.head.appendChild(s);
  }).catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

/** Draws the Google button in `el`. `onCredential` runs after a popup sign-in. */
export async function renderGoogleButton(el: HTMLElement, clientId: string, onCredential: (credential: string) => void): Promise<void> {
  const id = await load();
  const redirect = isIos() && isStandalone();
  id.initialize({
    client_id: clientId,
    callback: (r: { credential?: string }) => r.credential && onCredential(r.credential),
    ...(redirect ? { ux_mode: "redirect", login_uri: `${location.origin}/auth/google/callback` } : {}),
    auto_select: false,
    cancel_on_tap_outside: true,
  });
  id.renderButton(el, { theme: "filled_black", size: "large", text: "signin_with", shape: "pill" });
}

/** After signing out, don't sign the same account straight back in. */
export function forgetGoogleChoice() {
  window.google?.accounts?.id?.disableAutoSelect();
}
