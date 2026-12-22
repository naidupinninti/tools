/**
 * Access-request emails (same approach as DocMind): SMTP through Gmail with an
 * App Password. Without SMTP settings, emails are skipped with a warning, so
 * local runs work without email. Logs record the kind of email and how many
 * recipients, never addresses or contents. A failed email never fails the request.
 */
import { createTransport } from "nodemailer";
import type { UserRecord } from "../auth/users.js";

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
}

export interface MailSender {
  send(msg: MailMessage): Promise<void>;
}

export interface SmtpSettings {
  host: string;
  port: number;
  username: string;
  password: string;
}

export function createSmtpSender(s: SmtpSettings): MailSender {
  const transport = createTransport({
    host: s.host,
    port: s.port,
    secure: s.port === 465, // 465: TLS from the start; 587: STARTTLS (required below)
    requireTLS: s.port !== 465,
    auth: { user: s.username, pass: s.password },
    connectionTimeout: 20_000,
  });
  return {
    async send(msg) {
      await transport.sendMail({ from: `Market Watch <${s.username}>`, to: msg.to.join(", "), subject: msg.subject, text: msg.text });
    },
  };
}

/** Removes line breaks (header injection) and trims to `limit` characters. */
export const oneLine = (text: string, limit = 120) => text.replace(/[\r\n\t]+/g, " ").trim().slice(0, limit);

export interface MailerOptions {
  sender: MailSender | null;
  admins: string[];
  log?: (event: Record<string, unknown>) => void;
}

export class Mailer {
  private readonly log: (event: Record<string, unknown>) => void;

  constructor(private readonly opts: MailerOptions) {
    this.log = opts.log ?? ((e) => console.log(JSON.stringify(e)));
  }

  get configured(): boolean {
    return this.opts.sender !== null;
  }

  private async send(kind: string, msg: MailMessage): Promise<boolean> {
    if (!msg.to.length) return false;
    if (!this.opts.sender) {
      this.log({ severity: "WARNING", message: "email skipped", kind, reason: "smtp not configured" });
      return false;
    }
    try {
      await this.opts.sender.send({ ...msg, subject: oneLine(msg.subject, 200) });
    } catch (err) {
      this.log({ severity: "ERROR", message: "email failed", kind, error: err instanceof Error ? err.name : "unknown" });
      return false;
    }
    this.log({ severity: "INFO", message: "email sent", kind, recipients: msg.to.length });
    return true;
  }

  /** Tells the admins someone asked for access. */
  accessRequest(r: UserRecord, baseUrl: string): Promise<boolean> {
    return this.send("access_request", {
      to: [...this.opts.admins],
      subject: `Market Watch access request: ${oneLine(r.name, 60)}`,
      text:
        "Someone asked for access to Market Watch.\n\n" +
        `Name:   ${oneLine(r.name, 100)}\n` +
        `Email:  ${r.email}\n` +
        `When:   ${r.requestedAt} (UTC)\n\n` +
        `Why they want access:\n${r.reason}\n\n` +
        `Approve or reject it here:\n${baseUrl}/admin\n`,
    });
  }

  /** Tells the person the outcome (approved or rejected). */
  decision(r: UserRecord, baseUrl: string): Promise<boolean> {
    const hi = `Hi ${oneLine(r.name, 60)},\n\n`;
    if (r.status === "approved") {
      return this.send("decision_approved", {
        to: [r.email],
        subject: "Your Market Watch access is approved",
        text:
          hi +
          "Your request to use Market Watch has been approved. Sign in with this Google account to start:\n" +
          `${baseUrl}\n\n` +
          "Market data may be delayed or incomplete and is for information only. Nothing in Market Watch is investment advice.\n",
      });
    }
    return this.send(`decision_${r.status}`, {
      to: [r.email],
      subject: "Your Market Watch access request",
      text: hi + "Thanks for your interest in Market Watch. Unfortunately we can't give you access right now.\n",
    });
  }
}
