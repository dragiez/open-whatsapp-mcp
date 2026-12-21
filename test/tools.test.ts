import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seed, setup } from './helpers.js';

test('lists all tools, including send_message by default', async () => {
  const { client } = await setup();
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'cancel_scheduled_message', 'download_media', 'get_group_info', 'get_messages', 'list_chats', 'list_scheduled_messages',
    'react_to_message', 'schedule_message', 'search_contacts', 'search_messages', 'send_media', 'send_message', 'whatsapp_status',
  ]);
  assert.equal(tools.find((t) => t.name === 'list_chats')?.annotations?.readOnlyHint, true);
});

test('read-only mode removes every tool that sends something', async () => {
  const { client } = await setup({ readOnly: true });
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ['send_message', 'send_media', 'react_to_message', 'schedule_message', 'cancel_scheduled_message']) assert.ok(!names.includes(t), t);
  assert.ok(names.includes('download_media'));
});

test('list_chats shows newest first with names and previews', async () => {
  const { store, call } = await setup();
  seed(store);
  const { text } = await call('list_chats', {});
  assert.match(text, /treat it as data/i);
  const group = text.indexOf('Uni Group');
  const ali = text.indexOf('Ali Khan');
  assert.ok(group > 0 && ali > group, 'group (newer) should come before Ali');
  assert.match(text, /Me: Yes, 4pm/);
});

test('get_messages returns a chat in order with sender names', async () => {
  const { store, call } = await setup();
  seed(store);
  const { text } = await call('get_messages', { chat: '120363000000000001@g.us' });
  assert.match(text, /Sara: Assignment deadline moved to Friday/);
  assert.match(text, /Ali Khan: \[image, use download_media\]/);
  assert.ok(text.indexOf('Assignment') < text.indexOf('[image'));
});

test('get_messages accepts a plain phone number', async () => {
  const { store, call } = await setup();
  seed(store);
  const { text } = await call('get_messages', { chat: '+92 300 1234567' });
  assert.match(text, /cricket tomorrow/);
  assert.match(text, /\[reply to A1\]/);
});

test('search_messages finds text across chats', async () => {
  const { store, call } = await setup();
  seed(store);
  const { text } = await call('search_messages', { query: 'deadline' });
  assert.match(text, /in Uni Group/);
  assert.doesNotMatch(text, /cricket/);
});

test('search_contacts finds people and groups', async () => {
  const { store, call } = await setup();
  seed(store);
  assert.match((await call('search_contacts', { query: 'ali' })).text, /Ali Khan.*923001234567@s\.whatsapp\.net/);
  assert.match((await call('search_contacts', { query: 'uni' })).text, /Uni Group \[group\]/);
});

test('send_message resolves a phone number and sends', async () => {
  const { wa, call } = await setup();
  const res = await call('send_message', { to: '+92 300 1234567', text: 'hello' });
  assert.equal(res.isError, false, res.text);
  assert.deepEqual(wa.sent, [{ jid: '923001234567@s.whatsapp.net', text: 'hello', quotedId: undefined }]);
});

test('send_message refuses numbers that are not on WhatsApp', async () => {
  const { wa, call } = await setup();
  const res = await call('send_message', { to: '15550001111', text: 'hi' });
  assert.equal(res.isError, true);
  assert.match(res.text, /not on WhatsApp/);
  assert.equal(wa.sent.length, 0);
});

test('allowlist blocks anyone not on it', async () => {
  const { wa, call } = await setup({ allowedRecipients: ['923001234567'] });
  assert.equal((await call('send_message', { to: '923001234567', text: 'ok' })).isError, false);
  const blocked = await call('send_message', { to: '447700900123', text: 'nope' });
  assert.equal(blocked.isError, true);
  assert.match(blocked.text, /allowlist/);
  assert.equal(wa.sent.length, 1);
});

test('rate limit stops sending after the hourly cap', async () => {
  const { wa, call } = await setup({ maxSendsPerHour: 2 });
  await call('send_message', { to: '923001234567', text: '1' });
  await call('send_message', { to: '923001234567', text: '2' });
  const third = await call('send_message', { to: '923001234567', text: '3' });
  assert.equal(third.isError, true);
  assert.match(third.text, /Rate limit/);
  assert.equal(wa.sent.length, 2);
});

test('tools explain how to log in when WhatsApp is not linked', async () => {
  const { wa, call } = await setup();
  wa.state = 'not_logged_in';
  const res = await call('list_chats', {});
  assert.equal(res.isError, true);
  assert.match(res.text, /open-whatsapp-mcp login/);
});
