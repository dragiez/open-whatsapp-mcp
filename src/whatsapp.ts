import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import makeWASocket, {
  Browsers,
  BufferJSON,
  downloadMediaMessage,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { mediaPayload, type MediaType } from './media.js';
import { parseMessage } from './parse.js';
import type { Store } from './store.js';

export type ConnectionState = 'starting' | 'connecting' | 'open' | 'reconnecting' | 'not_logged_in' | 'logged_out';

export interface GatewayStatus {
  state: ConnectionState;
  me: { jid: string; name: string | null } | null;
}

/** What the MCP tools need from WhatsApp. Kept small so tests can fake it. */
export interface WhatsAppGateway {
  status(): GatewayStatus;
  sendText(jid: string, text: string, quotedId?: string): Promise<{ id: string; timestamp: number }>;
  sendMedia(jid: string, opts: SendMediaOptions): Promise<{ id: string; timestamp: number }>;
  /** Returns the JID for a phone number if it is on WhatsApp, else null. */
  lookupNumber(digits: string): Promise<string | null>;
  /** Download the file behind a stored media message. `raw` is what the store kept for it. */
  downloadMedia(raw: string): Promise<MediaFile>;
  groupInfo(jid: string): Promise<GroupInfo>;
  /** React to a message. An empty emoji removes your reaction. */
  react(chatJid: string, target: MessageTarget, emoji: string): Promise<void>;
}

export interface SendMediaOptions {
  filePath: string;
  mediaType?: MediaType;
  caption?: string;
  quotedId?: string;
}

export interface MediaFile {
  data: Buffer;
  mimetype: string | null;
  fileName: string | null;
}

export interface GroupInfo {
  jid: string;
  subject: string;
  description: string | null;
  owner: string | null;
  createdAt: number | null;
  participants: { jid: string; admin: 'admin' | 'superadmin' | null }[];
}

export interface MessageTarget {
  id: string;
  fromMe: boolean;
  participant?: string | null;
}


export interface StartOptions {
  /** 'login' is allowed to ask for a pairing code; 'serve' never does. */
  mode: 'login' | 'serve';
  phone?: string;
  onPairingCode?: (code: string) => void;
  onPairingError?: (reason: string, attempt: number, willRetry: boolean) => void;
  onQr?: (qr: string) => void;
  onOpen?: () => void;
  /** Called when a connection closes before it ever opened (login only). */
  onCloseBeforeOpen?: (code: number | undefined) => void;
  onHistory?: (count: number) => void;
}

export class WhatsAppClient implements WhatsAppGateway {
  private sock: WASocket | null = null;
  private state: ConnectionState = 'starting';
  private stopped = false;
  private reconnectAttempts = 0;
  private pairingRequested = false;
  private pairingAttempts = 0;
  private opts: StartOptions | null = null;
  readonly sessionDir: string;

  constructor(private config: Config, private store: Store, private log: Logger) {
    this.sessionDir = join(config.dataDir, 'session');
  }

  /** True only once a phone has actually finished linking, not just when a creds file exists. */
  get isRegistered(): boolean {
    const file = join(this.sessionDir, 'creds.json');
    if (!existsSync(file)) return false;
    try {
      return JSON.parse(readFileSync(file, 'utf8'))?.registered === true;
    } catch {
      return false;
    }
  }

  /** Remove a session that never finished linking, so login starts clean. */
  clearUnfinishedSession() {
    if (!this.isRegistered) rmSync(this.sessionDir, { recursive: true, force: true });
  }

  status(): GatewayStatus {
    const user = this.sock?.user;
    return {
      state: this.state,
      me: user ? { jid: user.id.replace(/:\d+@/, '@'), name: user.name ?? null } : null,
    };
  }

  async start(opts: StartOptions): Promise<void> {
    this.opts = opts;
    if (opts.mode === 'serve' && !this.isRegistered) {
      this.state = 'not_logged_in';
      return;
    }
    await this.connect();
  }

  async stop() {
    this.stopped = true;
    try {
      this.sock?.end(undefined);
    } catch {
      /* already closed */
    }
    this.sock = null;
  }

  async logout() {
    if (this.sock && this.state === 'open') {
      try {
        await this.sock.logout();
      } catch (e) {
        this.log.warn({ err: e }, 'logout request failed, removing local session anyway');
      }
    }
    await this.stop();
    rmSync(this.sessionDir, { recursive: true, force: true });
  }

  private async connect() {
    if (this.stopped) return;
    this.state = this.state === 'starting' ? 'connecting' : 'reconnecting';
    mkdirSync(this.sessionDir, { recursive: true, mode: 0o700 });

    // Use the newest WhatsApp Web version if we can look it up quickly. If not, leave it to
    // Baileys, which ships with a recent version. Never fall back to an old hardcoded one:
    // WhatsApp accepts the pairing code and then refuses to finish linking an outdated client.
    let version: [number, number, number] | undefined;
    try {
      const res = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 10_000)),
      ]);
      if (res.isLatest) version = res.version as [number, number, number];
    } catch {
      this.log.debug('could not fetch latest WA version, using the one bundled with Baileys');
    }

    const pairing = this.opts?.mode === 'login' && !!this.opts.phone;
    const { state, saveCreds } = await useMultiFileAuthState(this.sessionDir);
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      // While linking with a code, keep the connection up long enough to type it in.
      // Baileys otherwise rotates QR refs and drops the connection after about a minute.
      ...(pairing ? { qrTimeout: 180_000 } : {}),
      logger: this.log.child({ module: 'baileys' }, { level: this.log.level === 'debug' ? 'debug' : 'silent' }) as never,
      // WhatsApp refuses pairing-code requests from a "Desktop" device, so link as Chrome on macOS.
      browser: Browsers.macOS('Chrome'),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, this.log.child({}, { level: 'silent' }) as never),
      },
      // Keep the phone getting notifications: don't show this device as "online".
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,
      keepAliveIntervalMs: 10_000,
    });
    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);
    this.bindStore(sock);

    const registered = !!state.creds.registered;
    if (!registered && this.opts?.mode === 'login' && this.opts.phone && !this.pairingRequested) {
      this.pairingRequested = true;
      const phone = this.opts.phone;
      // Give the socket a moment to finish the handshake before asking for a code.
      setTimeout(async () => {
        if (this.sock !== sock) return;
        try {
          const code = await sock.requestPairingCode(phone);
          this.opts?.onPairingCode?.(code.match(/.{1,4}/g)?.join('-') ?? code);
        } catch (e) {
          this.log.debug({ err: e }, 'pairing code request failed');
          this.pairingAttempts++;
          const reason = (e as Error)?.message ?? String(e);
          const willRetry = this.pairingAttempts < 3;
          this.opts?.onPairingError?.(reason, this.pairingAttempts, willRetry);
          // Drop this socket without triggering the normal reconnect, wipe the half-made session, start fresh.
          this.sock = null;
          try { sock.end(undefined); } catch { /* already closed */ }
          rmSync(this.sessionDir, { recursive: true, force: true });
          this.pairingRequested = false;
          if (willRetry) setTimeout(() => void this.connect(), 3000);
        }
      }, 3000);
    }

    sock.ev.on('connection.update', (u) => {
      const { connection, lastDisconnect, qr } = u;
      if (qr && this.opts?.mode === 'login' && !this.opts.phone) this.opts.onQr?.(qr);

      if (connection === 'open') {
        this.state = 'open';
        this.reconnectAttempts = 0;
        this.log.info({ me: sock.user?.id }, 'connected to WhatsApp');
        void this.loadGroups(sock);
        this.opts?.onOpen?.();
      }

      if (connection === 'close') {
        if (this.sock !== sock) return;
        const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        if (this.state !== 'open') this.opts?.onCloseBeforeOpen?.(code);
        if (code === DisconnectReason.loggedOut) {
          this.state = 'logged_out';
          this.log.error('WhatsApp session was logged out. Run the login command again.');
          rmSync(this.sessionDir, { recursive: true, force: true });
          return;
        }
        if (this.stopped) return;
        this.state = 'reconnecting';
        // 515 (restart required) is normal right after pairing; reconnect at once.
        const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 2000 * 2 ** this.reconnectAttempts++);
        // 515 right after linking is WhatsApp asking for a normal restart, not a problem.
        if (code === DisconnectReason.restartRequired) this.log.debug('restart requested by WhatsApp, reconnecting');
        else this.log.warn({ code, delay }, 'connection closed, reconnecting');
        setTimeout(() => void this.connect(), delay);
      }
    });
  }

  private async loadGroups(sock: WASocket) {
    try {
      const groups = await sock.groupFetchAllParticipating();
      for (const g of Object.values(groups)) this.store.upsertChat({ jid: g.id, name: g.subject, isGroup: true });
    } catch (e) {
      this.log.debug({ err: e }, 'could not load groups');
    }
  }

  private saveMessages(messages: WAMessage[]) {
    for (const msg of messages) {
      const key = msg.key;
      // Learn LID <-> phone number pairs from message keys when WhatsApp gives them.
      if (key?.remoteJid?.endsWith('@lid') && key.remoteJidAlt?.endsWith('@s.whatsapp.net')) {
        this.store.addLidMapping(key.remoteJid, key.remoteJidAlt);
      }
      if (key?.participant?.endsWith('@lid') && key.participantAlt?.endsWith('@s.whatsapp.net')) {
        this.store.addLidMapping(key.participant, key.participantAlt);
      }
      const ev = parseMessage(msg);
      if (ev.kind === 'message') {
        // Keep the raw message for media, so it can be downloaded later.
        this.store.upsertMessage(ev.message, ev.hasMedia ? JSON.stringify(msg, BufferJSON.replacer) : null);
        if (ev.pushName && ev.message.senderJid) {
          this.store.upsertContact({ jid: ev.message.senderJid, notify: ev.pushName });
        }
      } else if (ev.kind === 'edit') {
        this.store.editMessage(ev.chatJid, ev.id, ev.text);
      } else if (ev.kind === 'delete') {
        this.store.markDeleted(ev.chatJid, ev.id);
      }
    }
  }

  private bindStore(sock: WASocket) {
    const s = this.store;
    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings }) => {
      for (const m of lidPnMappings ?? []) s.addLidMapping(m.lid, m.pn);
      for (const c of contacts) s.upsertContact({ jid: c.phoneNumber ?? c.id, name: c.name, notify: c.notify, lid: c.lid });
      for (const c of chats) {
        s.upsertChat({
          jid: c.id!,
          name: c.name ?? undefined,
          lastTimestamp: Number(c.conversationTimestamp ?? 0),
          unread: c.unreadCount ?? undefined,
        });
      }
      this.saveMessages(messages);
      this.opts?.onHistory?.(messages.length);
    });
    sock.ev.on('lid-mapping.update', (m) => s.addLidMapping(m.lid, m.pn));
    sock.ev.on('contacts.upsert', (cs) => {
      for (const c of cs) s.upsertContact({ jid: c.phoneNumber ?? c.id, name: c.name, notify: c.notify, lid: c.lid });
    });
    sock.ev.on('contacts.update', (cs) => {
      for (const c of cs) if (c.id) s.upsertContact({ jid: c.phoneNumber ?? c.id, name: c.name, notify: c.notify, lid: c.lid });
    });
    sock.ev.on('chats.upsert', (cs) => {
      for (const c of cs) {
        if (c.id) s.upsertChat({ jid: c.id, name: c.name ?? undefined, lastTimestamp: Number(c.conversationTimestamp ?? 0), unread: c.unreadCount ?? undefined });
      }
    });
    sock.ev.on('chats.update', (cs) => {
      for (const c of cs) {
        if (!c.id) continue;
        if (c.id) s.upsertChat({ jid: c.id, name: c.name ?? undefined, lastTimestamp: Number(c.conversationTimestamp ?? 0), unread: c.unreadCount ?? undefined });
      }
    });
    sock.ev.on('groups.upsert', (gs) => {
      for (const g of gs) s.upsertChat({ jid: g.id, name: g.subject, isGroup: true });
    });
    sock.ev.on('groups.update', (gs) => {
      for (const g of gs) if (g.id && g.subject) s.upsertChat({ jid: g.id, name: g.subject, isGroup: true });
    });
    sock.ev.on('messages.upsert', ({ messages }) => this.saveMessages(messages));
  }

  private buildQuoted(jid: string, quotedId?: string): WAMessage | undefined {
    if (!quotedId) return undefined;
    const row = this.store.db
      .prepare('SELECT from_me, sender_jid, text FROM messages WHERE chat_jid = ? AND id = ?')
      .get(this.store.canonical(jid), quotedId) as { from_me: number; sender_jid: string | null; text: string | null } | undefined;
    if (!row) return undefined;
    return {
      key: { remoteJid: jid, id: quotedId, fromMe: row.from_me === 1, participant: row.sender_jid ?? undefined },
      message: { conversation: row.text ?? '' },
    };
  }

  async sendText(jid: string, text: string, quotedId?: string) {
    const sock = this.requireOpen();
    const quoted = this.buildQuoted(jid, quotedId);
    const sent = await sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
    if (sent) this.saveMessages([sent]);
    return { id: sent?.key.id ?? '', timestamp: Math.floor(Date.now() / 1000) };
  }

  async sendMedia(jid: string, { filePath, mediaType, caption, quotedId }: SendMediaOptions) {
    const sock = this.requireOpen();
    const payload = mediaPayload(filePath, mediaType, caption);
    const quoted = this.buildQuoted(jid, quotedId);
    const sent = await sock.sendMessage(jid, payload, quoted ? { quoted } : undefined);
    if (sent) this.saveMessages([sent]);
    return { id: sent?.key.id ?? '', timestamp: Math.floor(Date.now() / 1000) };
  }

  private requireOpen(): WASocket {
    if (!this.sock || this.state !== 'open') throw new Error(`WhatsApp is not connected (state: ${this.state}).`);
    return this.sock;
  }

  async downloadMedia(raw: string): Promise<MediaFile> {
    const sock = this.requireOpen();
    const msg = JSON.parse(raw, BufferJSON.reviver) as WAMessage;
    const data = await downloadMediaMessage(msg, 'buffer', {}, {
      logger: this.log.child({}, { level: 'silent' }) as never,
      // Old media links expire. This asks the sender's phone to upload it again.
      reuploadRequest: sock.updateMediaMessage,
    });
    const m = msg.message ?? {};
    const inner = m.imageMessage ?? m.videoMessage ?? m.audioMessage ?? m.documentMessage ?? m.stickerMessage
      ?? m.documentWithCaptionMessage?.message?.documentMessage ?? m.viewOnceMessageV2?.message?.imageMessage
      ?? m.viewOnceMessageV2?.message?.videoMessage ?? m.ephemeralMessage?.message?.imageMessage ?? null;
    return {
      data,
      mimetype: inner?.mimetype ?? null,
      fileName: (inner as { fileName?: string | null } | null)?.fileName ?? null,
    };
  }

  async groupInfo(jid: string): Promise<GroupInfo> {
    const sock = this.requireOpen();
    const g = await sock.groupMetadata(jid);
    this.store.upsertChat({ jid: g.id, name: g.subject, isGroup: true });
    return {
      jid: g.id,
      subject: g.subject,
      description: g.desc ?? null,
      owner: g.owner ?? null,
      createdAt: g.creation ?? null,
      participants: g.participants.map((p) => ({
        jid: this.store.canonical(p.phoneNumber ?? p.id) ?? p.id,
        admin: (p.admin as 'admin' | 'superadmin' | null | undefined) ?? null,
      })),
    };
  }

  async react(chatJid: string, target: MessageTarget, emoji: string) {
    const sock = this.requireOpen();
    await sock.sendMessage(chatJid, {
      react: {
        text: emoji,
        key: { remoteJid: chatJid, id: target.id, fromMe: target.fromMe, participant: target.participant ?? undefined },
      },
    });
  }

  async lookupNumber(digits: string): Promise<string | null> {
    if (!this.sock || this.state !== 'open') throw new Error(`WhatsApp is not connected (state: ${this.state}).`);
    const res = await this.sock.onWhatsApp(digits);
    const hit = res?.find((r) => r.exists);
    return hit ? hit.jid : null;
  }
}
