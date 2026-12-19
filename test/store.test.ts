import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WAMessage } from '@whiskeysockets/baileys';
import { parseMessage } from '../src/parse.js';
import { Store } from '../src/store.js';

test('LID chats are merged into the phone-number chat once the mapping is known', () => {
  const s = new Store(':memory:');
  s.upsertMessage({ chatJid: '111@lid', id: 'X1', fromMe: false, senderJid: '111@lid', timestamp: 10, type: 'text', text: 'from lid', quotedId: null });
  s.upsertMessage({ chatJid: '923001234567@s.whatsapp.net', id: 'X2', fromMe: true, senderJid: null, timestamp: 20, type: 'text', text: 'from pn', quotedId: null });
  s.addLidMapping('111@lid', '923001234567@s.whatsapp.net');
  const msgs = s.getMessages('923001234567@s.whatsapp.net', { limit: 10 });
  assert.deepEqual(msgs.map((m) => m.text), ['from lid', 'from pn']);
  assert.equal(msgs[0].senderJid, '923001234567@s.whatsapp.net');
  assert.equal(s.listChats({ limit: 10 }).length, 1);
  // Reading by the LID now gives the same chat.
  assert.equal(s.getMessages('111@lid', { limit: 10 }).length, 2);
});

test('edits and deletes update the stored message', () => {
  const s = new Store(':memory:');
  s.upsertMessage({ chatJid: 'a@s.whatsapp.net', id: 'M', fromMe: false, senderJid: 'a@s.whatsapp.net', timestamp: 1, type: 'text', text: 'old', quotedId: null });
  s.editMessage('a@s.whatsapp.net', 'M', 'new');
  assert.equal(s.getMessages('a@s.whatsapp.net', { limit: 1 })[0].text, 'new');
  s.markDeleted('a@s.whatsapp.net', 'M');
  assert.equal(s.getMessages('a@s.whatsapp.net', { limit: 1 })[0].type, 'deleted');
});

const msg = (m: Partial<WAMessage>): WAMessage => m as WAMessage;

test('parseMessage reads text, captions, groups and skips noise', () => {
  const text = parseMessage(msg({ key: { remoteJid: 'a@s.whatsapp.net', id: '1', fromMe: false }, message: { conversation: 'hi' }, messageTimestamp: 100, pushName: 'Ali' }));
  assert.equal(text.kind, 'message');
  if (text.kind === 'message') {
    assert.equal(text.message.text, 'hi');
    assert.equal(text.message.senderJid, 'a@s.whatsapp.net');
    assert.equal(text.pushName, 'Ali');
  }

  const img = parseMessage(msg({ key: { remoteJid: 'g@g.us', id: '2', participant: 'b@s.whatsapp.net' }, message: { imageMessage: { caption: 'look' } }, messageTimestamp: 100 }));
  assert.ok(img.kind === 'message' && img.message.type === 'image' && img.message.text === 'look' && img.message.senderJid === 'b@s.whatsapp.net');

  const reply = parseMessage(msg({ key: { remoteJid: 'a@s.whatsapp.net', id: '3' }, message: { extendedTextMessage: { text: 'yes', contextInfo: { stanzaId: '1' } } }, messageTimestamp: 100 }));
  assert.ok(reply.kind === 'message' && reply.message.quotedId === '1');

  assert.equal(parseMessage(msg({ key: { remoteJid: 'status@broadcast', id: '4' }, message: { conversation: 'x' } })).kind, 'skip');
  assert.equal(parseMessage(msg({ key: { remoteJid: 'a@s.whatsapp.net', id: '5' }, message: { reactionMessage: { text: '👍' } } })).kind, 'skip');

  const del = parseMessage(msg({ key: { remoteJid: 'a@s.whatsapp.net', id: '6' }, message: { protocolMessage: { type: 0, key: { id: '1' } } } }));
  assert.deepEqual(del, { kind: 'delete', chatJid: 'a@s.whatsapp.net', id: '1' });
});

test('a v0.1 database is upgraded in place without losing messages', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { DatabaseSync } = await import('node:sqlite');
  const path = join(mkdtempSync(join(tmpdir(), 'owm-db-')), 'messages.db');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE messages (chat_jid TEXT NOT NULL, id TEXT NOT NULL, from_me INTEGER NOT NULL, sender_jid TEXT,
    ts INTEGER NOT NULL, type TEXT NOT NULL, text TEXT, quoted_id TEXT, PRIMARY KEY (chat_jid, id));
    INSERT INTO messages VALUES ('a@s.whatsapp.net', 'OLD', 0, 'a@s.whatsapp.net', 5, 'text', 'from v0.1', NULL);`);
  old.close();
  const s = new Store(path);
  assert.equal(s.getMessages('a@s.whatsapp.net', { limit: 5 })[0].text, 'from v0.1');
  s.upsertMessage({ chatJid: 'a@s.whatsapp.net', id: 'NEW', fromMe: false, senderJid: null, timestamp: 6, type: 'image', text: null, quotedId: null }, '{"x":1}');
  assert.equal(s.getMessageRef('a@s.whatsapp.net', 'NEW')?.raw, '{"x":1}');
  s.close();
});
