import { useCallback, useEffect, useState } from "react";

const BADGE_REFRESH_MS = 60_000;
const TITLE = "Market Watch";

/** "(2) Market Watch" while requests are waiting, so it shows in the tab. */
export function titleFor(pending: number | undefined): string {
  return pending ? `(${pending}) ${TITLE}` : TITLE;
}
import { ACCESS_LOST_EVENT, ApiError, getMe, type Me } from "./lib/api";
import { setStorageUser } from "./lib/storage";
import { App } from "./App";
import { AccessGate } from "./components/AccessGate";
import { AdminPage } from "./components/AdminPage";

/** Decides what to show: the access screens, the admin page, or the app. */
export function Root() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    getMe()
      .then((m) => {
        setMe(m);
        setError(null);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't reach Market Watch."));
  }, []);

  useEffect(() => {
    load();
    // A call failed because the session ended or access was removed: re-check.
    window.addEventListener(ACCESS_LOST_EVENT, load);
    return () => window.removeEventListener(ACCESS_LOST_EVENT, load);
  }, [load]);

  // Admins: keep the access-request count fresh (every minute while visible,
  // and right away when coming back to the tab or the Home Screen app).
  const isAdmin = me?.authMode === "google" && me.user?.isAdmin === true;
  useEffect(() => {
    if (!isAdmin) return;
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };
    const timer = setInterval(refresh, BADGE_REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [isAdmin, load]);

  const pending = me?.pendingRequests;
  useEffect(() => {
    document.title = titleFor(pending);
  }, [pending]);

  if (!me) {
    return (
      <main className="gate">
        <h1>Market Watch</h1>
        {error ? (
          <p className="banner error" role="alert">
            {error}{" "}
            <button type="button" className="link" onClick={load}>Try again</button>
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </main>
    );
  }

  if (me.status !== "approved" || !me.user) return <AccessGate me={me} onChange={setMe} />;

  const accounts = me.authMode === "google";
  if (accounts && location.pathname === "/admin") {
    return me.user.isAdmin ? (
      <AdminPage me={me} onChanged={load} />
    ) : (
      <main className="gate">
        <h1>Market Watch</h1>
        <p>This page is for admins. <a href="/">Go to your watchlist</a></p>
      </main>
    );
  }

  // Must run before App reads localStorage: each account has its own keys.
  setStorageUser(accounts ? me.user.email : null);
  return <App key={me.user.email} account={accounts ? { ...me.user, pendingRequests: me.pendingRequests ?? 0 } : null} />;
}
