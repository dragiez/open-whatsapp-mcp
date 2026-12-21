import { basename } from 'node:path';
import type { SendGuard } from './guard.js';
import type { Logger } from './logger.js';
import type { Store } from './store.js';
import type { WhatsAppGateway } from './whatsapp.js';

/** How late a scheduled message may still go out, e.g. after the server was off. */
const MAX_LATE_SECONDS = 6 * 3600;

/**
 * Sends scheduled messages when they come due. Runs inside the server, so a message only
 * goes out while the server is running. If the server was off for more than six hours past
 * the send time, the message is marked failed rather than sent late out of context.
 */
export async function runDueMessages(deps: { store: Store; wa: WhatsAppGateway; guard: SendGuard; log?: Logger }, now = Math.floor(Date.now() / 1000)) {
  const { store, wa, guard, log } = deps;
  if (wa.status().state !== 'open') return 0;
  let sent = 0;
  for (const row of store.dueScheduled(now)) {
    if (!store.claimScheduled(row.id)) continue;
    if (now - row.sendAt > MAX_LATE_SECONDS) {
      store.finishScheduled(row.id, { ok: false, error: 'server was offline at the send time, so it was not sent late' });
      continue;
    }
    const auditText = row.filePath
      ? `[${row.mediaType ?? 'file'}: ${basename(row.filePath)}]${row.text ? `\n${row.text}` : ''}`
      : row.text;
    try {
      guard.check(row.jid);
      const res = row.filePath
        ? await wa.sendMedia(row.jid, { filePath: row.filePath, mediaType: row.mediaType ?? undefined, caption: row.text || undefined })
        : await wa.sendText(row.jid, row.text);
      guard.record({ action: 'scheduled_message', to: row.jid, text: auditText, ok: true, id: res.id });
      store.finishScheduled(row.id, { ok: true, sentId: res.id });
      sent++;
    } catch (e) {
      const error = (e as Error).message;
      guard.record({ action: 'scheduled_message', to: row.jid, text: auditText, ok: false, error });
      store.finishScheduled(row.id, { ok: false, error });
      log?.warn({ id: row.id, error }, 'scheduled message failed');
    }
  }
  return sent;
}

export function startScheduler(deps: Parameters<typeof runDueMessages>[0], everyMs = 20_000) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runDueMessages(deps);
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
