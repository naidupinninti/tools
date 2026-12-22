import { useCallback, useEffect, useState } from "react";
import { ApiError, getAdminUsers, postDecision, type AdminUser, type Decision, type Me } from "../lib/api";
import { signOutHere } from "../lib/account";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

/** Actions offered for each status (the server enforces the same rules). */
const ACTIONS: Record<AdminUser["status"], { decision: Decision; label: string; secondary?: boolean }[]> = {
  pending: [
    { decision: "approved", label: "Approve" },
    { decision: "rejected", label: "Reject", secondary: true },
  ],
  approved: [{ decision: "revoked", label: "Remove access", secondary: true }],
  rejected: [{ decision: "approved", label: "Approve" }],
  revoked: [{ decision: "approved", label: "Restore access" }],
};

/** /admin: approve or reject access requests, and remove access later. */
export function AdminPage({ me, onChanged }: { me: Me; onChanged?: () => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [admins, setAdmins] = useState<string[]>([]);
  const [emailOn, setEmailOn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await getAdminUsers();
      setUsers(r.users);
      setAdmins(r.admins);
      setEmailOn(r.emailConfigured);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't load the user list.");
    }
  }, []);
  // Reload when the waiting count changes (Root re-checks it every minute).
  useEffect(() => void load(), [load, me.pendingRequests]);

  const decide = async (u: AdminUser, decision: Decision) => {
    if (decision === "revoked" && !confirm(`Remove ${u.email}'s access? Their alerts stop until you restore it.`)) return;
    setBusy(u.email);
    setNotice(null);
    try {
      const r = await postDecision(u.email, decision);
      setUsers((list) => list?.map((x) => (x.email === u.email ? r.user : x)) ?? null);
      onChanged?.(); // refresh the waiting count in the tab title
      const what = decision === "approved" ? "approved" : decision === "rejected" ? "rejected" : "removed";
      setNotice(
        `${u.email}: ${what}.` +
          (decision === "revoked" ? "" : r.emailed ? " They've been emailed." : " The email couldn't be sent; let them know yourself."),
      );
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save the decision.");
    } finally {
      setBusy(null);
    }
  };

  const pending = users?.filter((u) => u.status === "pending").length ?? 0;

  return (
    <>
      <header>
        <div>
          <h1>Market Watch · Access</h1>
          <p className="tagline">
            <a href="/">← Back to the watchlist</a>
          </p>
        </div>
        <div className="status small muted">
          {me.user?.email} ·{" "}
          <button type="button" className="link" onClick={() => void signOutHere()}>Sign out</button>
        </div>
      </header>
      <main>
        {!emailOn && (
          <div className="banner warn">
            Email isn't set up on the server (SMTP_USERNAME / SMTP_PASSWORD), so you won't be emailed about new requests and
            people won't be emailed your decisions.
          </div>
        )}
        {error && <div className="banner error" role="alert">{error}</div>}
        {notice && <div className="banner info" role="status">{notice}</div>}
        <section aria-labelledby="users-h">
          <div className="section-head">
            <h2 id="users-h">Access requests</h2>
            <span className="muted small">{users ? `${pending} waiting` : "Loading…"}</span>
          </div>
          {users && users.length === 0 ? (
            <p className="muted">No one has asked for access yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="users">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col">Why they want access</th>
                    <th scope="col">Requested</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {users?.map((u) => (
                    <tr key={u.email}>
                      <td>
                        <div className="sym">{u.name}</div>
                        <div className="muted small">{u.email}</div>
                      </td>
                      <td className="reason">{u.reason}</td>
                      <td className="small">{when(u.requestedAt)}</td>
                      <td>
                        <span className={`state user-${u.status}`}>{u.status}</span>
                        {u.decidedAt && <div className="muted small">{when(u.decidedAt)}</div>}
                      </td>
                      <td className="actions">
                        {ACTIONS[u.status].map((a) => (
                          <button
                            key={a.decision}
                            type="button"
                            className={a.secondary ? "secondary" : undefined}
                            disabled={busy === u.email}
                            onClick={() => void decide(u, a.decision)}
                          >
                            {a.label}
                          </button>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <p className="muted small">
          Admins (always allowed, set with ADMIN_EMAILS on the server): {admins.join(", ")}. Each person has their own
          watchlist, alerts and devices; price history is shared.
        </p>
      </main>
    </>
  );
}
