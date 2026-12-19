import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { loadConfig, type Config } from '../src/config.js';
import { SendGuard } from '../src/guard.js';
import { Store } from '../src/store.js';
import { createServer } from '../src/tools.js';
import type { GatewayStatus, WhatsAppGateway } from '../src/whatsapp.js';

export class FakeWhatsApp implements WhatsAppGateway {
  sent: { jid: string; text: string; quotedId?: string }[] = [];
  state: GatewayStatus['state'] = 'open';
  onWhatsApp = new Set<string>(['923001234567', '447700900123']);

  status(): GatewayStatus {
    return { state: this.state, me: { jid: '923330000000@s.whatsapp.net', name: 'Me' } };
  }
  async sendText(jid: string, text: string, quotedId?: string) {
    this.sent.push({ jid, text, quotedId });
    return { id: `SENT${this.sent.length}`, timestamp: 1766120000 };
  }
  async lookupNumber(digits: string) {
    return this.onWhatsApp.has(digits) ? `${digits}@s.whatsapp.net` : null;
  }
}

export async function setup(overrides: Partial<Config> = {}) {
  const config = { ...loadConfig({ WHATSAPP_MCP_TZ: 'UTC' }, []), ...overrides };
  const store = new Store(':memory:');
  const wa = new FakeWhatsApp();
  const guard = new SendGuard(config.allowedRecipients, config.maxSendsPerHour, null);
  const server = createServer({ config, store, wa, guard });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: res.content.map((c) => c.text).join('\n'), isError: !!res.isError };
  };
  return { config, store, wa, client, call };
}

export function seed(store: Store) {
  store.upsertContact({ jid: '923001234567@s.whatsapp.net', name: 'Ali Khan', notify: 'Ali' });
  store.upsertContact({ jid: '447700900123@s.whatsapp.net', notify: 'Sara' });
  store.upsertChat({ jid: '120363000000000001@g.us', name: 'Uni Group', isGroup: true });
  const base = 1766100000; // 2025-12-18T23:20:00Z
  store.upsertMessage({ chatJid: '923001234567@s.whatsapp.net', id: 'A1', fromMe: false, senderJid: '923001234567@s.whatsapp.net', timestamp: base, type: 'text', text: 'Are we still on for cricket tomorrow?', quotedId: null });
  store.upsertMessage({ chatJid: '923001234567@s.whatsapp.net', id: 'A2', fromMe: true, senderJid: null, timestamp: base + 60, type: 'text', text: 'Yes, 4pm at the ground', quotedId: 'A1' });
  store.upsertMessage({ chatJid: '120363000000000001@g.us', id: 'G1', fromMe: false, senderJid: '447700900123@s.whatsapp.net', timestamp: base + 120, type: 'text', text: 'Assignment deadline moved to Friday', quotedId: null });
  store.upsertMessage({ chatJid: '120363000000000001@g.us', id: 'G2', fromMe: false, senderJid: '923001234567@s.whatsapp.net', timestamp: base + 180, type: 'image', text: null, quotedId: null });
}
