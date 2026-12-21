import { chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { MediaType } from './media.js';

export interface StoredMessage {
  chatJid: string;
  id: string;
  fromMe: boolean;
  senderJid: string | null;
  senderName: string | null;
  timestamp: number;
  type: string;
  text: string | null;
  quotedId: string | null;
}

export interface ChatRow {
  jid: string;
  name: string | null;
  isGroup: boolean;
  lastTimestamp: number;
  unread: number;
  lastText: string | null;
  lastFromMe: boolean | null;
}

export interface ScheduledRow {
  id: number;
  jid: string;
  text: string;
  sendAt: number;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'cancelled';
  error: string | null;
  filePath: string | null;
  mediaType: MediaType | null;
}

const toScheduled = (r: Record<string, unknown>): ScheduledRow => ({
  id: r.id as number,
  jid: r.jid as string,
  text: r.text as string,
  sendAt: r.send_at as number,
  status: r.status as ScheduledRow['status'],
  error: (r.error as string) ?? null,
  filePath: (r.file_path as string) ?? null,
  mediaType: (r.media_type as MediaType) ?? null,
});

export interface ContactRow {
  jid: string;
  name: string | null;
  notify: string | null;
  lid: string | null;
}

/**
 * Local SQLite store. Uses node:sqlite so there is nothing native to compile,
 * which keeps `npx open-whatsapp-mcp` working on any machine with Node 22.
 */
export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    if (path !== ':memory:') {
      // Your chats live here. Keep the file readable only by you (no effect on Windows).
      try { chmodSync(path, 0o600); } catch { /* not supported here */ }
    }
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS chats (
        jid TEXT PRIMARY KEY,
        name TEXT,
        is_group INTEGER NOT NULL DEFAULT 0,
        last_ts INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS contacts (
        jid TEXT PRIMARY KEY,
        name TEXT,
        notify TEXT,
        lid TEXT
      );
      CREATE TABLE IF NOT EXISTS lid_map (
        lid TEXT PRIMARY KEY,
        pn TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        chat_jid TEXT NOT NULL,
        id TEXT NOT NULL,
        from_me INTEGER NOT NULL,
        sender_jid TEXT,
        ts INTEGER NOT NULL,
        type TEXT NOT NULL,
        text TEXT,
        quoted_id TEXT,
        PRIMARY KEY (chat_jid, id)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_chat_ts ON messages (chat_jid, ts);
      CREATE INDEX IF NOT EXISTS idx_messages_ts ON messages (ts);
      CREATE TABLE IF NOT EXISTS scheduled (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        jid TEXT NOT NULL,
        text TEXT NOT NULL,
        send_at INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        error TEXT,
        created_at INTEGER NOT NULL,
        sent_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled (status, send_at);
    `);
    // v0.2: media messages keep the raw message so they can be downloaded later.
    const cols = (this.db.prepare('PRAGMA table_info(messages)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('raw')) this.db.exec('ALTER TABLE messages ADD COLUMN raw TEXT');
    // scheduled messages may carry a local media file.
    const scols = (this.db.prepare('PRAGMA table_info(scheduled)').all() as { name: string }[]).map((c) => c.name);
    if (!scols.includes('file_path')) this.db.exec('ALTER TABLE scheduled ADD COLUMN file_path TEXT');
    if (!scols.includes('media_type')) this.db.exec('ALTER TABLE scheduled ADD COLUMN media_type TEXT');
  }

  close() {
    this.db.close();
  }

  // ---------- LID <-> phone number ----------

  addLidMapping(lid: string, pn: string) {
    if (!lid || !pn) return;
    this.db.prepare('INSERT INTO lid_map (lid, pn) VALUES (?, ?) ON CONFLICT(lid) DO UPDATE SET pn = excluded.pn').run(lid, pn);
    // Move anything that was stored under the LID over to the phone-number JID.
    this.db.prepare('UPDATE OR IGNORE messages SET chat_jid = ? WHERE chat_jid = ?').run(pn, lid);
    this.db.prepare('DELETE FROM messages WHERE chat_jid = ?').run(lid);
    this.db.prepare('UPDATE messages SET sender_jid = ? WHERE sender_jid = ?').run(pn, lid);
    const lidChat = this.db.prepare('SELECT * FROM chats WHERE jid = ?').get(lid) as Record<string, unknown> | undefined;
    if (lidChat) {
      this.upsertChat({ jid: pn, name: (lidChat.name as string) ?? undefined, lastTimestamp: lidChat.last_ts as number });
      this.db.prepare('DELETE FROM chats WHERE jid = ?').run(lid);
    }
    this.db.prepare('UPDATE contacts SET lid = ? WHERE jid = ?').run(lid, pn);
  }

  /** Prefer the phone-number JID when we know it. */
  canonical(jid: string | null | undefined): string | null {
    if (!jid) return null;
    if (jid.endsWith('@lid')) {
      const row = this.db.prepare('SELECT pn FROM lid_map WHERE lid = ?').get(jid) as { pn: string } | undefined;
      return row?.pn ?? jid;
    }
    return jid;
  }

  // ---------- chats ----------

  upsertChat(c: { jid: string; name?: string | null; isGroup?: boolean; lastTimestamp?: number; unread?: number }) {
    const jid = this.canonical(c.jid)!;
    this.db.prepare(`
      INSERT INTO chats (jid, name, is_group, last_ts, unread) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(excluded.name, chats.name),
        is_group = MAX(chats.is_group, excluded.is_group),
        last_ts = MAX(chats.last_ts, excluded.last_ts),
        unread = CASE WHEN ? THEN excluded.unread ELSE chats.unread END
    `).run(
      jid,
      c.name ?? null,
      c.isGroup || jid.endsWith('@g.us') ? 1 : 0,
      c.lastTimestamp ?? 0,
      c.unread ?? 0,
      c.unread === undefined ? 0 : 1,
    );
  }

  listChats(opts: { limit: number; query?: string; unreadOnly?: boolean; groupsOnly?: boolean }): ChatRow[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.query) {
      where.push(`(c.jid LIKE ? OR c.name LIKE ? OR ct.name LIKE ? OR ct.notify LIKE ?)`);
      const q = `%${opts.query}%`;
      params.push(q, q, q, q);
    }
    if (opts.unreadOnly) where.push('c.unread > 0');
    if (opts.groupsOnly) where.push('c.is_group = 1');
    const sql = `
      SELECT c.jid, COALESCE(c.name, ct.name, ct.notify) AS name, c.is_group, c.last_ts, c.unread,
             (SELECT text FROM messages m WHERE m.chat_jid = c.jid ORDER BY ts DESC LIMIT 1) AS last_text,
             (SELECT from_me FROM messages m WHERE m.chat_jid = c.jid ORDER BY ts DESC LIMIT 1) AS last_from_me
      FROM chats c LEFT JOIN contacts ct ON ct.jid = c.jid
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY c.last_ts DESC
      LIMIT ?`;
    params.push(opts.limit);
    return (this.db.prepare(sql).all(...params) as Record<string, unknown>[]).map((r) => ({
      jid: r.jid as string,
      name: (r.name as string) ?? null,
      isGroup: r.is_group === 1,
      lastTimestamp: r.last_ts as number,
      unread: r.unread as number,
      lastText: (r.last_text as string) ?? null,
      lastFromMe: r.last_from_me === null || r.last_from_me === undefined ? null : r.last_from_me === 1,
    }));
  }

  getChat(jid: string): ChatRow | null {
    const canon = this.canonical(jid)!;
    const r = this.db.prepare(`
      SELECT c.jid, COALESCE(c.name, ct.name, ct.notify) AS name, c.is_group, c.last_ts, c.unread
      FROM chats c LEFT JOIN contacts ct ON ct.jid = c.jid WHERE c.jid = ?`).get(canon) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      jid: r.jid as string,
      name: (r.name as string) ?? null,
      isGroup: r.is_group === 1,
      lastTimestamp: r.last_ts as number,
      unread: r.unread as number,
      lastText: null,
      lastFromMe: null,
    };
  }

  // ---------- contacts ----------

  upsertContact(c: { jid: string; name?: string | null; notify?: string | null; lid?: string | null }) {
    const jid = this.canonical(c.jid)!;
    this.db.prepare(`
      INSERT INTO contacts (jid, name, notify, lid) VALUES (?, ?, ?, ?)
      ON CONFLICT(jid) DO UPDATE SET
        name = COALESCE(excluded.name, contacts.name),
        notify = COALESCE(excluded.notify, contacts.notify),
        lid = COALESCE(excluded.lid, contacts.lid)
    `).run(jid, c.name ?? null, c.notify ?? null, c.lid ?? null);
  }

  searchContacts(query: string, limit: number): ContactRow[] {
    const q = `%${query}%`;
    const digits = query.replace(/\D/g, '');
    return this.db.prepare(`
      SELECT jid, name, notify, lid FROM contacts
      WHERE name LIKE ? OR notify LIKE ? ${digits ? 'OR jid LIKE ?' : ''}
      ORDER BY (name IS NULL), name LIMIT ?`)
      .all(...(digits ? [q, q, `%${digits}%`, limit] : [q, q, limit])) as unknown as ContactRow[];
  }

  displayName(jid: string | null): string | null {
    if (!jid) return null;
    const canon = this.canonical(jid)!;
    const r = this.db.prepare(`
      SELECT COALESCE(ct.name, c.name, ct.notify) AS n FROM (SELECT ? AS jid) x
      LEFT JOIN contacts ct ON ct.jid = x.jid LEFT JOIN chats c ON c.jid = x.jid`).get(canon) as { n: string | null } | undefined;
    return r?.n ?? null;
  }

  // ---------- messages ----------

  upsertMessage(m: Omit<StoredMessage, 'senderName'>, raw: string | null = null) {
    const chat = this.canonical(m.chatJid)!;
    const sender = this.canonical(m.senderJid);
    this.db.prepare(`
      INSERT INTO messages (chat_jid, id, from_me, sender_jid, ts, type, text, quoted_id, raw)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chat_jid, id) DO UPDATE SET
        text = COALESCE(excluded.text, messages.text),
        type = excluded.type,
        raw = COALESCE(excluded.raw, messages.raw)
    `).run(chat, m.id, m.fromMe ? 1 : 0, sender, m.timestamp, m.type, m.text, m.quotedId, raw);
    this.upsertChat({ jid: chat, lastTimestamp: m.timestamp });
  }

  editMessage(chatJid: string, id: string, newText: string) {
    this.db.prepare(`UPDATE messages SET text = ?, type = 'edited' WHERE chat_jid = ? AND id = ?`)
      .run(newText, this.canonical(chatJid), id);
  }

  markDeleted(chatJid: string, id: string) {
    this.db.prepare(`UPDATE messages SET text = NULL, type = 'deleted' WHERE chat_jid = ? AND id = ?`)
      .run(this.canonical(chatJid), id);
  }

  private mapRow = (r: Record<string, unknown>): StoredMessage => ({
    chatJid: r.chat_jid as string,
    id: r.id as string,
    fromMe: r.from_me === 1,
    senderJid: (r.sender_jid as string) ?? null,
    senderName: (r.sender_name as string) ?? null,
    timestamp: r.ts as number,
    type: r.type as string,
    text: (r.text as string) ?? null,
    quotedId: (r.quoted_id as string) ?? null,
  });

  getMessages(chatJid: string, opts: { limit: number; before?: number; after?: number }): StoredMessage[] {
    const params: (string | number)[] = [this.canonical(chatJid)!];
    let extra = '';
    if (opts.before) { extra += ' AND m.ts < ?'; params.push(opts.before); }
    if (opts.after) { extra += ' AND m.ts > ?'; params.push(opts.after); }
    params.push(opts.limit);
    const rows = this.db.prepare(`
      SELECT m.*, COALESCE(ct.name, ct.notify) AS sender_name FROM messages m
      LEFT JOIN contacts ct ON ct.jid = m.sender_jid
      WHERE m.chat_jid = ? ${extra}
      ORDER BY m.ts DESC LIMIT ?`).all(...params) as Record<string, unknown>[];
    return rows.map(this.mapRow).reverse();
  }

  searchMessages(query: string, opts: { limit: number; chatJid?: string; after?: number }): StoredMessage[] {
    const params: (string | number)[] = [`%${query}%`];
    let extra = '';
    if (opts.chatJid) { extra += ' AND m.chat_jid = ?'; params.push(this.canonical(opts.chatJid)!); }
    if (opts.after) { extra += ' AND m.ts > ?'; params.push(opts.after); }
    params.push(opts.limit);
    const rows = this.db.prepare(`
      SELECT m.*, COALESCE(ct.name, ct.notify) AS sender_name FROM messages m
      LEFT JOIN contacts ct ON ct.jid = m.sender_jid
      WHERE m.text LIKE ? ${extra}
      ORDER BY m.ts DESC LIMIT ?`).all(...params) as Record<string, unknown>[];
    return rows.map(this.mapRow);
  }

  /** What's needed to point at an existing message (for replies, reactions and downloads). */
  getMessageRef(chatJid: string, id: string): { chatJid: string; fromMe: boolean; senderJid: string | null; type: string; text: string | null; raw: string | null } | null {
    const r = this.db.prepare('SELECT chat_jid, from_me, sender_jid, type, text, raw FROM messages WHERE chat_jid = ? AND id = ?')
      .get(this.canonical(chatJid), id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      chatJid: r.chat_jid as string,
      fromMe: r.from_me === 1,
      senderJid: (r.sender_jid as string) ?? null,
      type: r.type as string,
      text: (r.text as string) ?? null,
      raw: (r.raw as string) ?? null,
    };
  }

  /** Find a message by id alone, for when the caller doesn't know the chat. */
  findChatOfMessage(id: string): string | null {
    const r = this.db.prepare('SELECT chat_jid FROM messages WHERE id = ? LIMIT 1').get(id) as { chat_jid: string } | undefined;
    return r?.chat_jid ?? null;
  }

  // ---------- scheduled messages ----------

  addScheduled(
    jid: string,
    text: string,
    sendAt: number,
    now = Math.floor(Date.now() / 1000),
    media: { filePath: string; mediaType?: MediaType } | null = null,
  ): number {
    const r = this.db
      .prepare('INSERT INTO scheduled (jid, text, send_at, created_at, file_path, media_type) VALUES (?, ?, ?, ?, ?, ?)')
      .run(jid, text, sendAt, now, media?.filePath ?? null, media?.mediaType ?? null);
    return Number(r.lastInsertRowid);
  }

  listScheduled(includeDone = false): ScheduledRow[] {
    const rows = this.db.prepare(`SELECT * FROM scheduled ${includeDone ? '' : "WHERE status = 'pending'"} ORDER BY send_at LIMIT 200`).all() as Record<string, unknown>[];
    return rows.map(toScheduled);
  }

  dueScheduled(now: number): ScheduledRow[] {
    return (this.db.prepare("SELECT * FROM scheduled WHERE status = 'pending' AND send_at <= ? ORDER BY send_at").all(now) as Record<string, unknown>[]).map(toScheduled);
  }

  /** Only pending messages can be cancelled. Returns true if one was. */
  cancelScheduled(id: number): boolean {
    return Number(this.db.prepare("UPDATE scheduled SET status = 'cancelled' WHERE id = ? AND status = 'pending'").run(id).changes) > 0;
  }

  /** Claim a pending message before sending, so two loops can never send it twice. */
  claimScheduled(id: number): boolean {
    return Number(this.db.prepare("UPDATE scheduled SET status = 'sending' WHERE id = ? AND status = 'pending'").run(id).changes) > 0;
  }

  finishScheduled(id: number, result: { ok: true; sentId: string } | { ok: false; error: string }) {
    if (result.ok) this.db.prepare("UPDATE scheduled SET status = 'sent', sent_id = ? WHERE id = ?").run(result.sentId, id);
    else this.db.prepare("UPDATE scheduled SET status = 'failed', error = ? WHERE id = ?").run(result.error, id);
  }

  stats() {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      chats: one('SELECT COUNT(*) AS n FROM chats'),
      contacts: one('SELECT COUNT(*) AS n FROM contacts'),
      messages: one('SELECT COUNT(*) AS n FROM messages'),
    };
  }
}
