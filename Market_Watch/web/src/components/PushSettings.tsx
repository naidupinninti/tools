import { useEffect, useState } from "react";
import { ApiError, postPushStatus, postPushSubscribe, postPushTest, postPushUnsubscribe } from "../lib/api";
import { currentSubscription, pushSupport, subscribe } from "../lib/push";

type Status = "checking" | "off" | "on" | "blocked" | "working";

/**
 * "Alerts on this device" panel: shown only when the server can send push.
 * Tells the parent whether this device is subscribed, so the page doesn't show
 * a second (duplicate) system notification for the same alert.
 */
export function PushSettings({ publicKey, onSubscribedChange }: { publicKey: string; onSubscribedChange: (on: boolean) => void }) {
  const support = pushSupport();
  const [status, setStatus] = useState<Status>("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (support !== "supported") return;
    let cancelled = false;
    (async () => {
      try {
        const sub = await currentSubscription();
        if (!sub) return void (!cancelled && setStatus(Notification.permission === "denied" ? "blocked" : "off"));
        // Make sure the server still has this device (it drops expired ones).
        const { subscribed } = await postPushStatus(sub.endpoint);
        if (!subscribed) await postPushSubscribe(sub.toJSON());
        if (cancelled) return;
        setEndpoint(sub.endpoint);
        setStatus("on");
      } catch {
        if (!cancelled) setStatus("off");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [support]);

  useEffect(() => onSubscribedChange(status === "on"), [status, onSubscribedChange]);

  if (support === "ios-needs-home-screen") {
    return (
      <section className="push" aria-labelledby="push-h">
        <h2 id="push-h">Alerts on this iPhone</h2>
        <p>
          To get alerts while Market Watch is closed, add it to your Home Screen: tap <strong>Share</strong>{" "}
          <span aria-hidden="true">⎋</span>, then <strong>Add to Home Screen</strong>. Open Market Watch from the
          new icon and turn alerts on there. (Needs iOS 16.4 or later.)
        </p>
      </section>
    );
  }
  if (support === "unsupported") return null;

  // Runs directly in the tap handler: iPhone only allows the prompt from a tap.
  const turnOn = () => {
    setMessage(null);
    setStatus("working");
    subscribe(publicKey)
      .then(async (sub) => {
        await postPushSubscribe(sub.toJSON());
        setEndpoint(sub.endpoint);
        setStatus("on");
        setMessage("Alerts are on for this device.");
      })
      .catch((err) => {
        const denied = Notification.permission === "denied";
        setStatus(denied ? "blocked" : "off");
        setMessage(denied ? null : err instanceof ApiError ? err.message : "Couldn't turn on alerts on this device.");
      });
  };

  const turnOff = async () => {
    setMessage(null);
    setStatus("working");
    try {
      const sub = await currentSubscription();
      if (sub) {
        await postPushUnsubscribe(sub.endpoint).catch(() => undefined);
        await sub.unsubscribe();
      }
      setEndpoint(null);
      setStatus("off");
    } catch {
      setStatus("on");
      setMessage("Couldn't turn off alerts on this device.");
    }
  };

  const test = async () => {
    if (!endpoint) return;
    setMessage("Sending…");
    try {
      const r = await postPushTest(endpoint);
      setMessage(r.sent ? "Test sent. It should arrive in a few seconds." : "The test couldn't be delivered. Try turning alerts off and on again.");
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : "Couldn't send a test.");
    }
  };

  return (
    <section className="push" aria-labelledby="push-h">
      <div className="section-head">
        <h2 id="push-h">Alerts on this device</h2>
        {status === "on" && <span className="pill live">● On</span>}
      </div>
      {status === "blocked" ? (
        <p className="muted">
          Notifications are blocked for Market Watch. On iPhone, allow them in Settings → Notifications → Market
          Watch; in a desktop browser, in the site settings.
        </p>
      ) : status === "on" ? (
        <>
          <p className="muted small">
            Stop/target alerts reach this device even when Market Watch is closed. The server checks once a minute
            during regular market hours (9:30–4:00 ET).
          </p>
          <div className="push-actions">
            <button type="button" onClick={test}>Send test notification</button>
            <button type="button" className="secondary" onClick={turnOff}>Turn off</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small">
            Get stop/target alerts as notifications even when Market Watch is closed or your phone is locked.
          </p>
          <button type="button" onClick={turnOn} disabled={status === "working" || status === "checking"}>
            {status === "working" ? "Turning on…" : "Turn on alerts on this device"}
          </button>
        </>
      )}
      {message && <p className="small" role="status">{message}</p>}
    </section>
  );
}
