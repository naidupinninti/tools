/**
 * Who may use Market Watch.
 *
 * Admins (ADMIN_EMAILS) always may. Everyone else signs in with Google, asks
 * for access, and is approved or rejected by an admin:
 *   new → pending → approved | rejected;  approved → revoked;  rejected/revoked → approved.
 * The list is small, so it is loaded once and kept in memory (the service runs
 * as one instance). A change is stored first and only then applied in memory,
 * so a failed write never shows as done.
 */
export type UserStatus = "pending" | "approved" | "rejected" | "revoked";
/** `new`: signed in but never asked for access. */
export type AccessStatus = UserStatus | "new";
export type Decision = "approved" | "rejected" | "revoked";

export interface UserRecord {
  email: string; // lower-case; the key
  name: string;
  reason: string;
  status: UserStatus;
  requestedAt: string; // ISO
  decidedAt: string | null;
  decidedBy: string | null;
}

export interface UserStore {
  list(): Promise<UserRecord[]>;
  /** Inserts or replaces the record with this email. */
  save(record: UserRecord): Promise<void>;
}

export class AccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Unanswered requests beyond this are refused (and no email is sent), to cap spam. */
export const MAX_PENDING = 50;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export class UserRegistry {
  private users: Map<string, UserRecord> | null = null;
  private loading: Promise<Map<string, UserRecord>> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  readonly admins: ReadonlySet<string>;

  constructor(
    private readonly store: UserStore,
    admins: string[],
    private readonly now: () => Date = () => new Date(),
  ) {
    this.admins = new Set(admins.map(normalizeEmail).filter(Boolean));
  }

  isAdmin(email: string): boolean {
    return this.admins.has(normalizeEmail(email));
  }

  private all(): Promise<Map<string, UserRecord>> {
    this.loading ??= this.store
      .list()
      .then((list) => (this.users = new Map(list.map((u) => [u.email, u]))))
      .catch((err) => {
        this.loading = null; // retry on the next call
        throw err;
      });
    return this.loading;
  }

  /** One write at a time, so two decisions can't interleave. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.writes.then(fn, fn);
    this.writes = p.catch(() => undefined);
    return p;
  }

  async get(email: string): Promise<UserRecord | null> {
    return (await this.all()).get(normalizeEmail(email)) ?? null;
  }

  /** Admins count as approved. */
  async status(email: string): Promise<AccessStatus> {
    if (this.isAdmin(email)) return "approved";
    return (await this.get(email))?.status ?? "new";
  }

  async isAllowed(email: string): Promise<boolean> {
    return (await this.status(email)) === "approved";
  }

  /** Everyone allowed right now: admins and approved users. */
  async allowedEmails(): Promise<Set<string>> {
    const out = new Set(this.admins);
    for (const u of (await this.all()).values()) if (u.status === "approved") out.add(u.email);
    return out;
  }

  /** How many requests are waiting for a decision. */
  async pendingCount(): Promise<number> {
    let n = 0;
    for (const u of (await this.all()).values()) if (u.status === "pending") n++;
    return n;
  }

  /** Pending first, then newest request first. */
  async list(): Promise<UserRecord[]> {
    const order: Record<UserStatus, number> = { pending: 0, approved: 1, revoked: 2, rejected: 3 };
    return [...(await this.all()).values()].sort(
      (a, b) => order[a.status] - order[b.status] || b.requestedAt.localeCompare(a.requestedAt),
    );
  }

  /** Records a new access request. Only someone who never asked before can ask. */
  request(email: string, name: string, reason: string): Promise<UserRecord> {
    return this.serial(async () => {
      const key = normalizeEmail(email);
      const users = await this.all();
      if (this.isAdmin(key)) throw new AccessError("You already have access.", 409);
      const existing = users.get(key);
      if (existing) {
        const msg =
          existing.status === "pending"
            ? "Your request is already waiting for approval."
            : existing.status === "approved"
              ? "You already have access."
              : "Your access was declined or removed. Contact the owner if you think this is a mistake.";
        throw new AccessError(msg, 409);
      }
      const pending = [...users.values()].filter((u) => u.status === "pending").length;
      if (pending >= MAX_PENDING) throw new AccessError("Too many requests are waiting right now. Please try again later.", 429);
      const record: UserRecord = {
        email: key,
        name,
        reason,
        status: "pending",
        requestedAt: this.now().toISOString(),
        decidedAt: null,
        decidedBy: null,
      };
      await this.store.save(record);
      users.set(key, record);
      return record;
    });
  }

  decide(email: string, decision: Decision, admin: string): Promise<UserRecord> {
    return this.serial(async () => {
      const key = normalizeEmail(email);
      const users = await this.all();
      const cur = users.get(key);
      if (!cur) throw new AccessError("No access request from that address.", 404);
      if (this.isAdmin(key)) throw new AccessError("Admins can't be changed here (see ADMIN_EMAILS).", 400);
      const allowed: Record<Decision, UserStatus[]> = {
        approved: ["pending", "rejected", "revoked"],
        rejected: ["pending"],
        revoked: ["approved"],
      };
      if (!allowed[decision].includes(cur.status)) {
        throw new AccessError(`Can't change a ${cur.status} user to ${decision}.`, 409);
      }
      const record: UserRecord = { ...cur, status: decision, decidedAt: this.now().toISOString(), decidedBy: normalizeEmail(admin) };
      await this.store.save(record);
      users.set(key, record);
      return record;
    });
  }
}

/** In-memory store: local runs without BigQuery, and tests. */
export class MemoryUserStore implements UserStore {
  readonly records = new Map<string, UserRecord>();
  async list() {
    return [...this.records.values()];
  }
  async save(r: UserRecord) {
    this.records.set(r.email, r);
  }
}
