import { appendFileSync } from 'node:fs';

/** Strip a phone number or JID down to the part people recognise. */
export function idOf(jidOrPhone: string): string {
  const s = jidOrPhone.trim();
  if (s.includes('@')) return s.endsWith('@s.whatsapp.net') ? s.split('@')[0].split(':')[0] : s;
  return s.replace(/\D/g, '');
}

/**
 * Everything that stands between the AI and actually sending a message:
 * an optional allowlist, a rate limit, and an audit log of every attempt.
 */
export class SendGuard {
  private sent: number[] = [];

  constructor(
    private allowed: string[] | null,
    private maxPerHour: number,
    private auditPath: string | null,
    private now: () => number = Date.now,
  ) {}

  isAllowed(jid: string): boolean {
    if (!this.allowed) return true;
    const target = idOf(jid);
    return this.allowed.some((a) => idOf(a) === target);
  }

  /**
   * Throws a readable error if this send should not happen.
   * Pass rateLimit: false to check only the allowlist (scheduling counts when it actually sends).
   */
  check(jid: string, opts: { rateLimit?: boolean } = {}) {
    if (!this.isAllowed(jid)) {
      throw new Error(`Sending to ${idOf(jid)} is blocked: it is not on the allowlist (WHATSAPP_MCP_ALLOW).`);
    }
    if (opts.rateLimit !== false && this.maxPerHour > 0) {
      const hourAgo = this.now() - 3_600_000;
      this.sent = this.sent.filter((t) => t > hourAgo);
      if (this.sent.length >= this.maxPerHour) {
        throw new Error(`Rate limit reached: ${this.maxPerHour} messages per hour (WHATSAPP_MCP_MAX_SENDS_PER_HOUR).`);
      }
    }
  }

  record(entry: { action?: string; to: string; text: string; ok: boolean; error?: string; id?: string }) {
    if (entry.ok) this.sent.push(this.now());
    if (!this.auditPath) return;
    try {
      const { action = 'send_message', ...rest } = entry;
      appendFileSync(this.auditPath, `${JSON.stringify({ at: new Date(this.now()).toISOString(), action, ...rest })}\n`);
    } catch {
      /* the audit log must never break sending */
    }
  }
}
