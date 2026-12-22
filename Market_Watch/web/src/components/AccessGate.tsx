import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, postAccessRequest, postGoogleCredential, type Me } from "../lib/api";
import { renderGoogleButton } from "../lib/googleSignIn";
import { signOutHere } from "../lib/account";

/**
 * Everything someone sees before they may use Market Watch: sign in, ask for
 * access, wait for approval, or a declined / removed notice.
 */
export function AccessGate({ me, onChange }: { me: Me; onChange: (me: Me) => void }) {
  return (
    <main className="gate">
      <h1>Market Watch</h1>
      <p className="tagline">Near real-time watchlist with stop and target alerts.</p>
      {me.status === "signed_out" ? (
        <SignIn clientId={me.googleClientId ?? ""} onChange={onChange} />
      ) : me.status === "new" ? (
        <RequestAccess me={me} onChange={onChange} />
      ) : (
        <section aria-labelledby="gate-h">
          <h2 id="gate-h">{me.status === "pending" ? "Request sent" : "No access"}</h2>
          <p>
            {me.status === "pending"
              ? `Thanks! Your request is waiting for approval. We'll email ${me.user?.email} when it's approved.`
              : me.status === "revoked"
                ? "Your access to Market Watch has been removed."
                : "Your access request was declined."}
          </p>
          <SignedInAs me={me} />
        </section>
      )}
    </main>
  );
}

function SignedInAs({ me }: { me: Me }) {
  return (
    <p className="muted small">
      Signed in as {me.user?.email}.{" "}
      <button type="button" className="link" onClick={() => void signOutHere()}>Use a different account</button>
    </p>
  );
}

function SignIn({ clientId, onChange }: { clientId: string; onChange: (me: Me) => void }) {
  const button = useRef<HTMLDivElement>(null);
  const failedRedirect = new URLSearchParams(location.search).get("signin") === "failed";
  const [error, setError] = useState<string | null>(failedRedirect ? "Google sign-in couldn't be verified. Please try again." : null);

  useEffect(() => {
    if (!button.current) return;
    if (!clientId) return void setError("Sign-in isn't configured on the server (GOOGLE_CLIENT_ID).");
    renderGoogleButton(button.current, clientId, (credential) => {
      setError(null);
      postGoogleCredential(credential)
        .then(onChange)
        .catch((e) => setError(e instanceof ApiError ? e.message : "Sign-in failed. Please try again."));
    }).catch((e: Error) => setError(e.message));
  }, [clientId, onChange]);

  return (
    <section aria-labelledby="gate-h">
      <h2 id="gate-h">Sign in</h2>
      <p>Sign in with your Google account. New here? After you sign in you can ask for access.</p>
      <div ref={button} className="gsi-button" />
      {error && <p className="banner error" role="alert">{error}</p>}
    </section>
  );
}

function RequestAccess({ me, onChange }: { me: Me; onChange: (me: Me) => void }) {
  const [name, setName] = useState(me.user?.name ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await postAccessRequest(name.trim(), reason.trim());
      onChange({ ...me, status: r.status });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't send your request. Please try again.");
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="gate-h">
      <h2 id="gate-h">Request access</h2>
      <p>Market Watch is invite-only. Tell us a little about yourself and the owner will review your request.</p>
      <form className="request" onSubmit={submit}>
        <label htmlFor="req-name">Your name</label>
        <input id="req-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoComplete="name" />
        <label htmlFor="req-reason">Why would you like access?</label>
        <textarea id="req-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={4} required />
        <button type="submit" disabled={busy || !name.trim() || !reason.trim()}>{busy ? "Sending…" : "Request access"}</button>
      </form>
      {error && <p className="banner error" role="alert">{error}</p>}
      <SignedInAs me={me} />
    </section>
  );
}
