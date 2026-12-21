import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig, type Config } from '../src/config.js';
import { SendGuard } from '../src/guard.js';
import { Store } from '../src/store.js';
import { createServer } from '../src/tools.js';
import type { GatewayStatus, GroupInfo, MediaFile, MessageTarget, SendMediaOptions, WhatsAppGateway } from '../src/whatsapp.js';

// A 1x1 PNG, so download_media has a real image to hand back.
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export class FakeWhatsApp implements WhatsAppGateway {
  sent: { jid: string; text: string; quotedId?: string }[] = [];
  sentMedia: ({ jid: string } & SendMediaOptions)[] = [];
  state: GatewayStatus['state'] = 'open';
  onWhatsApp = new Set<string>(['923001234567', '447700900123']);

  status(): GatewayStatus {
    return { state: this.state, me: { jid: '923330000000@s.whatsapp.net', name: 'Me' } };
  }
  async sendText(jid: string, text: string, quotedId?: string) {
    this.sent.push({ jid, text, quotedId });
    return { id: `SENT${this.sent.length}`, timestamp: 1766120000 };
  }
  async sendMedia(jid: string, opts: SendMediaOptions) {
    this.sentMedia.push({ jid, ...opts });
    return { id: `MEDIA${this.sentMedia.length}`, timestamp: 1766120000 };
  }
  async lookupNumber(digits: string) {
    return this.onWhatsApp.has(digits) ? `${digits}@s.whatsapp.net` : null;
  }
  downloads: string[] = [];
  async downloadMedia(raw: string): Promise<MediaFile> {
    this.downloads.push(raw);
    const kind = JSON.parse(raw).kind as string;
    if (kind === 'image') return { data: TINY_PNG, mimetype: 'image/png', fileName: null };
    return { data: Buffer.from('%PDF-1.4 fake'), mimetype: 'application/pdf', fileName: 'Notes.pdf' };
  }
  async groupInfo(jid: string): Promise<GroupInfo> {
    return {
      jid, subject: 'Uni Group', description: 'Assignments and deadlines', owner: '923001234567@s.whatsapp.net', createdAt: 1700000000,
      participants: [
        { jid: '447700900123@s.whatsapp.net', admin: null },
        { jid: '923001234567@s.whatsapp.net', admin: 'superadmin' },
      ],
    };
  }
  reactions: { chatJid: string; target: MessageTarget; emoji: string }[] = [];
  async react(chatJid: string, target: MessageTarget, emoji: string) {
    this.reactions.push({ chatJid, target, emoji });
  }
}

export async function setup(overrides: Partial<Config> = {}, clientCaps: ConstructorParameters<typeof Client>[1] = undefined) {
  const config = { ...loadConfig({ WHATSAPP_MCP_TZ: 'UTC' }, []), mediaDir: mkdtempSync(join(tmpdir(), 'owm-media-')), ...overrides };
  const store = new Store(':memory:');
  const wa = new FakeWhatsApp();
  const guard = new SendGuard(config.allowedRecipients, config.maxSendsPerHour, null);
  const server = createServer({ config, store, wa, guard });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' }, clientCaps);
  await Promise.all([server.connect(a), client.connect(b)]);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean };
    return { text: res.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), content: res.content, isError: !!res.isError };
  };
  return { config, store, wa, guard, client, call };
}

export function seed(store: Store) {
  store.upsertContact({ jid: '923001234567@s.whatsapp.net', name: 'Ali Khan', notify: 'Ali' });
  store.upsertContact({ jid: '447700900123@s.whatsapp.net', notify: 'Sara' });
  store.upsertChat({ jid: '120363000000000001@g.us', name: 'Uni Group', isGroup: true });
  const base = 1766100000; // 2025-12-18T23:20:00Z
  store.upsertMessage({ chatJid: '923001234567@s.whatsapp.net', id: 'A1', fromMe: false, senderJid: '923001234567@s.whatsapp.net', timestamp: base, type: 'text', text: 'Are we still on for cricket tomorrow?', quotedId: null });
  store.upsertMessage({ chatJid: '923001234567@s.whatsapp.net', id: 'A2', fromMe: true, senderJid: null, timestamp: base + 60, type: 'text', text: 'Yes, 4pm at the ground', quotedId: 'A1' });
  store.upsertMessage({ chatJid: '120363000000000001@g.us', id: 'G1', fromMe: false, senderJid: '447700900123@s.whatsapp.net', timestamp: base + 120, type: 'text', text: 'Assignment deadline moved to Friday', quotedId: null });
  store.upsertMessage({ chatJid: '120363000000000001@g.us', id: 'G2', fromMe: false, senderJid: '923001234567@s.whatsapp.net', timestamp: base + 180, type: 'image', text: null, quotedId: null }, JSON.stringify({ kind: 'image' }));
  store.upsertMessage({ chatJid: '120363000000000001@g.us', id: 'G3', fromMe: false, senderJid: '447700900123@s.whatsapp.net', timestamp: base + 240, type: 'document', text: '[file: Notes.pdf]', quotedId: null }, JSON.stringify({ kind: 'document' }));
}
