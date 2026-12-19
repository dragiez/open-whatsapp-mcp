import { DatabaseSync } from 'node:sqlite';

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
    `);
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

  upsertMessage(m: Omit<StoredMessage, 'senderName'>) {
    const chat = this.canonical(m.chatJid)!;
    const sender = this.canonical(m.senderJid);
    this.db.prepare(`
      INSERT INTO messages (chat_jid, id, from_me, sender_jid, ts, type, text, quoted_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(chat_jid, id) DO UPDATE SET
        text = COALESCE(excluded.text, messages.text),
        type = excluded.type
    `).run(chat, m.id, m.fromMe ? 1 : 0, sender, m.timestamp, m.type, m.text, m.quotedId);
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

  stats() {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      chats: one('SELECT COUNT(*) AS n FROM chats'),
      contacts: one('SELECT COUNT(*) AS n FROM contacts'),
      messages: one('SELECT COUNT(*) AS n FROM messages'),
    };
  }
}
