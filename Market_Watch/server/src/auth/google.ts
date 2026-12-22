/**
 * Google token checks (signature, audience, expiry and issuer are verified by
 * google-auth-library against Google's published keys):
 *  - the browser's "Sign in with Google" ID token, issued for our OAuth client;
 *  - Cloud Scheduler's OIDC token on POST /internal/record. The service URL is
 *    public now, so the app itself must check that the caller is the scheduler.
 */
import { OAuth2Client } from "google-auth-library";

export interface GoogleUser {
  email: string;
  name: string;
}

/** Throws if the credential isn't a valid ID token for `clientId` with a verified email. */
export type GoogleVerifier = (credential: string) => Promise<GoogleUser>;
/** True only for a valid token from the scheduler's service account. */
export type SchedulerVerifier = (authorizationHeader: string | undefined) => Promise<boolean>;

export function createGoogleVerifier(clientId: string, client = new OAuth2Client()): GoogleVerifier {
  return async (credential) => {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    const p = ticket.getPayload();
    if (!p?.email || p.email_verified !== true) throw new Error("Google account email is not verified");
    return { email: p.email.toLowerCase(), name: p.name || p.email };
  };
}

export function createSchedulerVerifier(audience: string, serviceAccount: string, client = new OAuth2Client()): SchedulerVerifier {
  const expected = serviceAccount.toLowerCase();
  return async (header) => {
    const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
    if (!m) return false;
    try {
      const ticket = await client.verifyIdToken({ idToken: m[1]!, audience });
      const p = ticket.getPayload();
      return p?.email_verified === true && p.email?.toLowerCase() === expected;
    } catch {
      return false;
    }
  };
}
