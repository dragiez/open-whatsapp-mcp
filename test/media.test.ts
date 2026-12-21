import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { SendGuard } from '../src/guard.js';
import { checkMediaFile, detectMediaType, MAX_MEDIA_BYTES, mediaPayload, mimeOf } from '../src/media.js';
import { runDueMessages } from '../src/scheduler.js';
import { Store } from '../src/store.js';
import { setup, TINY_PNG } from './helpers.js';

const workDir = mkdtempSync(join(tmpdir(), 'owm-media-test-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

function makeFile(name: string, data: Buffer | string = 'sample'): string {
  const p = join(workDir, name);
  writeFileSync(p, data);
  return p;
}

// ---------- media helpers ----------

test('detectMediaType and mimeOf classify common extensions and fall back cleanly', () => {
  assert.equal(detectMediaType('/tmp/clip.mp4'), 'video');
  assert.equal(detectMediaType('/tmp/clip.MOV'), 'video');
  assert.equal(detectMediaType('/tmp/photo.jpg'), 'image');
  assert.equal(detectMediaType('/tmp/photo.PNG'), 'image');
  assert.equal(detectMediaType('/tmp/voice.ogg'), 'audio');
  assert.equal(detectMediaType('/tmp/track.mp3'), 'audio');
  assert.equal(detectMediaType('/tmp/report.pdf'), 'document');
  assert.equal(detectMediaType('/tmp/archive.unknown'), 'document');
  assert.equal(detectMediaType('/tmp/noext'), 'document');

  assert.equal(mimeOf('/tmp/clip.mp4'), 'video/mp4');
  assert.equal(mimeOf('/tmp/photo.PNG'), 'image/png');
  assert.equal(mimeOf('/tmp/voice.ogg'), 'audio/ogg; codecs=opus');
  assert.equal(mimeOf('/tmp/report.pdf'), 'application/pdf');
  assert.equal(mimeOf('/tmp/archive.unknown'), 'application/octet-stream');
});

test('checkMediaFile validates path, existence, regular file, size and type override', () => {
  const png = makeFile('check.png', TINY_PNG);
  assert.equal(checkMediaFile(png), 'image');
  assert.equal(checkMediaFile(png, 'document'), 'document');

  assert.throws(() => checkMediaFile('relative/path.png'), /absolute path/);
  assert.throws(() => checkMediaFile(join(workDir, 'does-not-exist.png')), /not found or not readable/i);
  assert.throws(() => checkMediaFile(workDir), /Not a regular file/);

  const empty = makeFile('empty.txt', '');
  assert.throws(() => checkMediaFile(empty), /File is empty/);

  const huge = makeFile('huge.mp4', 'x');
  truncateSync(huge, MAX_MEDIA_BYTES + 1);
  assert.throws(() => checkMediaFile(huge), /under 100 MB/);
});

test('mediaPayload builds Baileys payloads for video, image, audio and document', () => {
  const mp4 = makeFile('demo.mp4', 'fake-mp4');
  assert.deepEqual(mediaPayload(mp4, undefined, 'Watch this'), {
    video: { url: mp4 },
    mimetype: 'video/mp4',
    caption: 'Watch this',
  });

  const png = makeFile('pic.png', TINY_PNG);
  assert.deepEqual(mediaPayload(png), {
    image: { url: png },
    mimetype: 'image/png',
  });

  const mp3 = makeFile('note.mp3', 'fake-mp3');
  assert.deepEqual(mediaPayload(mp3, undefined, 'ignored caption'), {
    audio: { url: mp3 },
    mimetype: 'audio/mpeg',
  });

  const pdf = makeFile('agenda.pdf', '%PDF-1.4');
  assert.deepEqual(mediaPayload(pdf, undefined, 'Meeting agenda'), {
    document: { url: pdf },
    fileName: 'agenda.pdf',
    mimetype: 'application/pdf',
    caption: 'Meeting agenda',
  });

  // Explicit mediaType overrides fall back to a matching MIME type when extension does not match.
  const bin = makeFile('raw.bin', 'binary');
  assert.equal((mediaPayload(bin, 'video') as { mimetype: string }).mimetype, 'video/mp4');
  assert.equal((mediaPayload(bin, 'image') as { mimetype: string }).mimetype, 'image/jpeg');
  assert.equal((mediaPayload(bin, 'audio') as { mimetype: string }).mimetype, 'audio/mpeg');
});

// ---------- send_media tool ----------

test('send_media sends a local file with auto-detected type, caption and reply_to', async () => {
  const { wa, call } = await setup();
  const png = makeFile('sunset.png', TINY_PNG);
  const res = await call('send_media', {
    to: '+92 300 1234567',
    file_path: png,
    caption: 'Nice view',
    reply_to: 'A1',
  });
  assert.equal(res.isError, false, res.text);
  assert.match(res.text, /Sent image sunset\.png/);
  assert.deepEqual(wa.sentMedia, [{
    jid: '923001234567@s.whatsapp.net',
    filePath: png,
    mediaType: 'image',
    caption: 'Nice view',
    quotedId: 'A1',
  }]);
});

test('send_media supports explicit media_type override and rejects invalid files', async () => {
  const { wa, call } = await setup();
  const png = makeFile('raw-doc.png', TINY_PNG);
  const ok = await call('send_media', { to: '923001234567', file_path: png, media_type: 'document' });
  assert.equal(ok.isError, false, ok.text);
  assert.equal(wa.sentMedia[0].mediaType, 'document');

  const rel = await call('send_media', { to: '923001234567', file_path: 'relative.png' });
  assert.equal(rel.isError, true);
  assert.match(rel.text, /absolute path/);

  const missing = await call('send_media', { to: '923001234567', file_path: join(workDir, 'nope.jpg') });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /not found or not readable/i);
  assert.equal(wa.sentMedia.length, 1);
});

test('send_media enforces allowlist, rate limit and confirm-sends', async () => {
  const { wa, call } = await setup({ allowedRecipients: ['923001234567'], maxSendsPerHour: 1 });
  const pdf = makeFile('handout.pdf', '%PDF-1.4');

  const blocked = await call('send_media', { to: '447700900123', file_path: pdf });
  assert.equal(blocked.isError, true);
  assert.match(blocked.text, /allowlist/);

  assert.equal((await call('send_media', { to: '923001234567', file_path: pdf })).isError, false);
  const limited = await call('send_media', { to: '923001234567', file_path: pdf });
  assert.equal(limited.isError, true);
  assert.match(limited.text, /Rate limit/);
  assert.equal(wa.sentMedia.length, 1);

  // confirm-sends prompts with file type, basename and caption.
  const confirmed = await setup({ confirmSends: true }, { capabilities: { elicitation: { form: {} } } });
  let approve = false;
  const prompts: string[] = [];
  confirmed.client.setRequestHandler(ElicitRequestSchema, async (req) => {
    prompts.push(req.params.message);
    return { action: 'accept', content: { approve } };
  });
  const declined = await confirmed.call('send_media', { to: '923001234567', file_path: pdf, caption: 'Draft' });
  assert.equal(declined.isError, true);
  assert.match(prompts[0], /\[document: handout\.pdf\]/);
  assert.match(prompts[0], /Draft/);
  assert.equal(confirmed.wa.sentMedia.length, 0);

  approve = true;
  assert.equal((await confirmed.call('send_media', { to: '923001234567', file_path: pdf, caption: 'Final' })).isError, false);
  assert.equal(confirmed.wa.sentMedia.length, 1);
});

test('send_media returns an error when WhatsApp is not connected', async () => {
  const { wa, call } = await setup();
  wa.state = 'not_logged_in';
  const png = makeFile('offline.png', TINY_PNG);
  const res = await call('send_media', { to: '923001234567', file_path: png });
  assert.equal(res.isError, true);
  assert.match(res.text, /open-whatsapp-mcp login/);
  assert.equal(wa.sentMedia.length, 0);
});

// ---------- scheduled media ----------

test('schedule_message and list_scheduled_messages support media with or without captions', async () => {
  const { call } = await setup();
  const soon = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
  const png = makeFile('poster.png', TINY_PNG);

  // Neither text nor file_path is refused.
  const neither = await call('schedule_message', { to: '923001234567', send_at: `${soon} 09:00` });
  assert.equal(neither.isError, true);
  assert.match(neither.text, /provide text, or a file_path/i);

  const blank = await call('schedule_message', { to: '923001234567', text: '   ', send_at: `${soon} 09:00` });
  assert.equal(blank.isError, true);

  const badFile = await call('schedule_message', { to: '923001234567', file_path: join(workDir, 'missing.mp4'), send_at: `${soon} 09:00` });
  assert.equal(badFile.isError, true);
  assert.match(badFile.text, /Not scheduled/);

  // Media with caption, media without caption, and plain text.
  assert.equal((await call('schedule_message', { to: '923001234567', file_path: png, text: 'See you there', send_at: `${soon} 09:00` })).isError, false);
  assert.equal((await call('schedule_message', { to: '923001234567', file_path: png, send_at: `${soon} 10:00` })).isError, false);
  assert.equal((await call('schedule_message', { to: '923001234567', text: 'Just text', send_at: `${soon} 11:00` })).isError, false);

  const listed = (await call('list_scheduled_messages')).text;
  assert.match(listed, /#1 \[pending\].*\[image: poster\.png\] See you there/);
  assert.match(listed, /#2 \[pending\].*\[image: poster\.png\]$/m);
  assert.match(listed, /#3 \[pending\].*: Just text$/m);
});

test('scheduler sends due media via sendMedia, text via sendText, and records audit entries', async () => {
  const { store, wa } = await setup();
  const auditPath = join(workDir, 'sched-audit.log');
  const guard = new SendGuard(['923001234567'], 0, auditPath);
  const now = 1_800_000_000;
  const mp4 = makeFile('promo.mp4', 'fake-video');

  store.addScheduled('923001234567@s.whatsapp.net', 'Watch this', now - 10, now - 60, { filePath: mp4, mediaType: 'video' });
  store.addScheduled('923001234567@s.whatsapp.net', '', now - 5, now - 60, { filePath: mp4, mediaType: 'video' });
  store.addScheduled('923001234567@s.whatsapp.net', 'Plain reminder', now - 1);
  store.addScheduled('447700900123@s.whatsapp.net', 'Blocked', now - 1, now - 60, { filePath: mp4, mediaType: 'video' });

  assert.equal(await runDueMessages({ store, wa, guard }, now), 3);
  assert.deepEqual(wa.sentMedia, [
    { jid: '923001234567@s.whatsapp.net', filePath: mp4, mediaType: 'video', caption: 'Watch this' },
    { jid: '923001234567@s.whatsapp.net', filePath: mp4, mediaType: 'video', caption: undefined },
  ]);
  assert.deepEqual(wa.sent.map((s) => s.text), ['Plain reminder']);

  const statuses = store.listScheduled(true).map((r) => r.status);
  assert.deepEqual(statuses, ['sent', 'sent', 'sent', 'failed']);

  const auditLines = readFileSync(auditPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; text: string; ok: boolean });
  assert.equal(auditLines[0].text, '[video: promo.mp4]\nWatch this');
  assert.equal(auditLines[1].text, '[video: promo.mp4]');
  assert.equal(auditLines[2].text, 'Plain reminder');
  assert.equal(auditLines[3].ok, false);
});

test('a v0.2 database without scheduled media columns is upgraded in place', () => {
  const dbPath = join(workDir, 'v02.db');
  const old = new DatabaseSync(dbPath);
  old.exec(`
    CREATE TABLE scheduled (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT NOT NULL,
      text TEXT NOT NULL,
      send_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      error TEXT,
      created_at INTEGER NOT NULL,
      sent_id TEXT
    );
    INSERT INTO scheduled (jid, text, send_at, created_at) VALUES ('a@s.whatsapp.net', 'legacy text', 2000000000, 1999999000);
  `);
  old.close();

  const store = new Store(dbPath);
  const existing = store.listScheduled();
  assert.equal(existing.length, 1);
  assert.equal(existing[0].text, 'legacy text');
  assert.equal(existing[0].filePath, null);
  assert.equal(existing[0].mediaType, null);

  const png = makeFile('upgraded.png', TINY_PNG);
  store.addScheduled('a@s.whatsapp.net', 'with image', 2000000100, 1999999100, { filePath: png, mediaType: 'image' });
  const rows = store.listScheduled();
  assert.equal(rows.length, 2);
  assert.equal(rows[1].filePath, png);
  assert.equal(rows[1].mediaType, 'image');
  store.close();
});
