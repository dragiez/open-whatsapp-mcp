import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { runDueMessages } from '../src/scheduler.js';
import { parseUserTime } from '../src/time.js';
import { seed, setup, TINY_PNG } from './helpers.js';

const GROUP = '120363000000000001@g.us';

// ---------- media ----------

test('download_media saves a photo and shows it to the model', async () => {
  const { store, call } = await setup();
  seed(store);
  const res = await call('download_media', { message_id: 'G2' });
  assert.equal(res.isError, false, res.text);
  const path = res.text.split('\n')[1];
  assert.ok(path.endsWith('G2.png'), path);
  assert.deepEqual(readFileSync(path), TINY_PNG);
  const img = res.content.find((c) => c.type === 'image');
  assert.equal(img?.mimeType, 'image/png');
  assert.equal(img?.data, TINY_PNG.toString('base64'));
});

test('download_media keeps the file name for documents and does not inline them', async () => {
  const { store, call } = await setup();
  seed(store);
  const res = await call('download_media', { message_id: 'G3', chat: GROUP });
  assert.match(res.text, /"Notes\.pdf"/);
  assert.ok(res.text.trim().endsWith('G3.pdf'));
  assert.ok(!res.content.some((c) => c.type === 'image'));
});

test('download_media explains when a message has no media', async () => {
  const { store, call } = await setup();
  seed(store);
  const res = await call('download_media', { message_id: 'G1' });
  assert.equal(res.isError, true);
  assert.match(res.text, /no downloadable media/);
  assert.equal((await call('download_media', { message_id: 'nope' })).isError, true);
});

test('get_messages points media messages to download_media', async () => {
  const { store, call } = await setup();
  seed(store);
  assert.match((await call('get_messages', { chat: GROUP })).text, /\[file: Notes\.pdf\] \[document, use download_media\]/);
});

// ---------- groups ----------

test('get_group_info lists members with admins first', async () => {
  const { store, call } = await setup();
  seed(store);
  const { text } = await call('get_group_info', { chat: GROUP });
  assert.match(text, /Group: Uni Group/);
  assert.match(text, /Members \(2\)/);
  assert.ok(text.indexOf('Ali Khan') < text.indexOf('Sara'), 'owner should be listed before members');
  assert.match(text, /Ali Khan .*\[owner\]/);
  assert.equal((await call('get_group_info', { chat: '923001234567@s.whatsapp.net' })).isError, true);
});

// ---------- reactions ----------

test('react_to_message targets the right message and respects the allowlist', async () => {
  const { store, wa, call } = await setup({ allowedRecipients: [GROUP] });
  seed(store);
  const res = await call('react_to_message', { message_id: 'G1', emoji: '👍' });
  assert.equal(res.isError, false, res.text);
  assert.deepEqual(wa.reactions, [{ chatJid: GROUP, target: { id: 'G1', fromMe: false, participant: '447700900123@s.whatsapp.net' }, emoji: '👍' }]);
  const blocked = await call('react_to_message', { message_id: 'A1', emoji: '❤️' });
  assert.equal(blocked.isError, true);
  assert.match(blocked.text, /allowlist/);
});

// ---------- scheduling ----------

test('schedule, list and cancel a message', async () => {
  const { call } = await setup();
  const res = await call('schedule_message', { to: '923001234567', text: 'Happy birthday!', send_at: '2099-01-01 09:00' });
  assert.equal(res.isError, true, 'more than a year away should be refused');
  const soon = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
  const ok = await call('schedule_message', { to: '923001234567', text: 'Happy birthday!', send_at: `${soon} 09:00` });
  assert.equal(ok.isError, false, ok.text);
  assert.match(ok.text, /Scheduled #1/);
  assert.match((await call('list_scheduled_messages')).text, /#1 \[pending\].*Happy birthday/);
  assert.equal((await call('cancel_scheduled_message', { id: 1 })).isError, false);
  assert.equal((await call('cancel_scheduled_message', { id: 1 })).isError, true);
  assert.match((await call('list_scheduled_messages')).text, /Nothing is waiting/);
  assert.match((await call('list_scheduled_messages', { include_done: true })).text, /\[cancelled\]/);
});

test('scheduling refuses times in the past and unreadable times', async () => {
  const { call } = await setup();
  assert.match((await call('schedule_message', { to: '923001234567', text: 'x', send_at: '2020-01-01 09:00' })).text, /past/);
  assert.match((await call('schedule_message', { to: '923001234567', text: 'x', send_at: 'next tuesday' })).text, /Could not read/);
});

test('the scheduler sends due messages once, and skips ones that are far too late', async () => {
  const { store, wa, guard } = await setup();
  const now = 1_800_000_000;
  store.addScheduled('923001234567@s.whatsapp.net', 'on time', now - 10);
  store.addScheduled('923001234567@s.whatsapp.net', 'way late', now - 7 * 3600);
  store.addScheduled('923001234567@s.whatsapp.net', 'later', now + 600);

  wa.state = 'reconnecting';
  assert.equal(await runDueMessages({ store, wa, guard }, now), 0, 'nothing goes out while disconnected');

  wa.state = 'open';
  assert.equal(await runDueMessages({ store, wa, guard }, now), 1);
  assert.equal(await runDueMessages({ store, wa, guard }, now), 0, 'a sent message is never sent twice');
  assert.deepEqual(wa.sent.map((s) => s.text), ['on time']);
  const all = store.listScheduled(true);
  assert.deepEqual(all.map((r) => r.status), ['failed', 'sent', 'pending']);
  assert.match(all[0].error ?? '', /offline/);
});

test('scheduled messages still obey the allowlist when they send', async () => {
  const { store, wa, guard } = await setup({ allowedRecipients: ['923001234567'] });
  const now = 1_800_000_000;
  store.addScheduled('447700900123@s.whatsapp.net', 'sneaky', now - 5);
  await runDueMessages({ store, wa, guard: Object.assign(guard, {}) }, now);
  assert.equal(wa.sent.length, 0);
  assert.equal(store.listScheduled(true)[0].status, 'failed');
});

// ---------- time zones ----------

test('times without a zone are read in the configured time zone', () => {
  assert.equal(parseUserTime('2026-12-20 09:00', 'Asia/Karachi'), Date.UTC(2026, 11, 20, 4, 0) / 1000);
  assert.equal(parseUserTime('2026-12-20 09:00', 'UTC'), Date.UTC(2026, 11, 20, 9, 0) / 1000);
  assert.equal(parseUserTime('2026-07-01 12:00', 'Europe/London'), Date.UTC(2026, 6, 1, 11, 0) / 1000, 'summer time');
  assert.equal(parseUserTime('2026-12-20T09:00:00Z', 'Asia/Karachi'), Date.UTC(2026, 11, 20, 9, 0) / 1000);
  assert.equal(parseUserTime('2026-12-20', 'Asia/Kolkata'), Date.UTC(2026, 11, 19, 18, 30) / 1000);
  assert.equal(parseUserTime('tomorrow', 'UTC'), null);
});

// ---------- confirm before send ----------

test('confirm-sends asks the user, and only sends on approval', async () => {
  const { client, wa, call } = await setup({ confirmSends: true }, { capabilities: { elicitation: { form: {} } } });
  let answer = true;
  const prompts: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return { action: 'accept', content: { approve: answer } };
  });
  assert.equal((await call('send_message', { to: '923001234567', text: 'approved one' })).isError, false);
  answer = false;
  const no = await call('send_message', { to: '923001234567', text: 'declined one' });
  assert.equal(no.isError, true);
  assert.match(no.text, /did not approve/);
  assert.deepEqual(wa.sent.map((s) => s.text), ['approved one']);
  assert.match(prompts[0], /approved one/);
});

test('confirm-sends refuses to send when the client cannot ask', async () => {
  const { wa, call } = await setup({ confirmSends: true });
  const res = await call('send_message', { to: '923001234567', text: 'hi' });
  assert.equal(res.isError, true);
  assert.match(res.text, /cannot show confirmation prompts/);
  assert.equal(wa.sent.length, 0);
});

// ---------- audit log ----------

test('every send attempt is written to the audit log', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { SendGuard } = await import('../src/guard.js');
  const path = join(mkdtempSync(join(tmpdir(), 'owm-audit-')), 'audit.log');
  const g = new SendGuard(['1'], 0, path);
  g.record({ action: 'send_message', to: '1@s.whatsapp.net', text: 'hi', ok: true, id: 'X' });
  g.record({ to: '2@s.whatsapp.net', text: 'no', ok: false, error: 'blocked' });
  const lines = readFileSync(path, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.action, l.ok]), [['send_message', true], ['send_message', false]]);
  assert.ok(existsSync(path));
});
