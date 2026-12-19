import { getContentType, normalizeMessageContent, toNumber, type WAMessage, type proto } from '@whiskeysockets/baileys';
import type { StoredMessage } from './store.js';

/** Message types that carry nothing worth storing. */
const SKIP = new Set([
  'protocolMessage',
  'senderKeyDistributionMessage',
  'reactionMessage',
  'pollUpdateMessage',
  'messageContextInfo',
  'keepInChatMessage',
  'pinInChatMessage',
]);

const TYPE_NAMES: Record<string, string> = {
  conversation: 'text',
  extendedTextMessage: 'text',
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  contactMessage: 'contact',
  contactsArrayMessage: 'contacts',
  locationMessage: 'location',
  liveLocationMessage: 'live_location',
  pollCreationMessage: 'poll',
  pollCreationMessageV2: 'poll',
  pollCreationMessageV3: 'poll',
  eventMessage: 'event',
};

export function textOf(content: proto.IMessage | null | undefined): string | null {
  const m = normalizeMessageContent(content);
  if (!m) return null;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage) return m.imageMessage.caption || null;
  if (m.videoMessage) return m.videoMessage.caption || null;
  if (m.documentMessage) {
    const name = m.documentMessage.fileName || m.documentMessage.title;
    const cap = m.documentMessage.caption;
    return [name && `[file: ${name}]`, cap].filter(Boolean).join(' ') || null;
  }
  if (m.audioMessage) return m.audioMessage.ptt ? '[voice note]' : '[audio]';
  if (m.contactMessage) return `[contact: ${m.contactMessage.displayName ?? ''}]`;
  if (m.locationMessage) {
    const l = m.locationMessage;
    return `[location: ${l.name ? `${l.name}, ` : ''}${l.degreesLatitude}, ${l.degreesLongitude}]`;
  }
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
  if (poll) return `[poll: ${poll.name} | ${(poll.options ?? []).map((o) => o.optionName).join(' / ')}]`;
  return null;
}

function quotedIdOf(content: proto.IMessage | null | undefined): string | null {
  const m = normalizeMessageContent(content);
  if (!m) return null;
  const type = getContentType(m);
  if (!type) return null;
  const inner = m[type] as { contextInfo?: proto.IContextInfo } | undefined;
  return inner?.contextInfo?.stanzaId ?? null;
}

export const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

export type ParsedEvent =
  | { kind: 'message'; message: Omit<StoredMessage, 'senderName'>; pushName: string | null; hasMedia: boolean }
  | { kind: 'edit'; chatJid: string; id: string; text: string }
  | { kind: 'delete'; chatJid: string; id: string }
  | { kind: 'skip' };

/** Turn a raw Baileys message into something we can store. */
export function parseMessage(msg: WAMessage): ParsedEvent {
  const key = msg.key;
  const chatJid = key?.remoteJid;
  if (!chatJid || !key.id || chatJid === 'status@broadcast' || chatJid.endsWith('@newsletter')) {
    return { kind: 'skip' };
  }
  const content = normalizeMessageContent(msg.message);
  if (!content) return { kind: 'skip' };

  // Edits and deletes come in as protocol messages.
  const proto = content.protocolMessage;
  if (proto?.key?.id) {
    const target = proto.key.remoteJid || chatJid;
    if (proto.type === 0 /* REVOKE */) return { kind: 'delete', chatJid: target, id: proto.key.id };
    if (proto.editedMessage) {
      const t = textOf(proto.editedMessage);
      if (t) return { kind: 'edit', chatJid: target, id: proto.key.id, text: t };
    }
    return { kind: 'skip' };
  }

  const type = getContentType(content);
  if (!type || SKIP.has(type)) return { kind: 'skip' };

  const isGroup = chatJid.endsWith('@g.us');
  const fromMe = !!key.fromMe;
  const senderJid = fromMe ? null : isGroup ? key.participant ?? null : chatJid;

  const typeName = TYPE_NAMES[type] ?? type.replace(/Message$/, '');
  return {
    kind: 'message',
    pushName: fromMe ? null : msg.pushName ?? null,
    hasMedia: MEDIA_TYPES.has(typeName),
    message: {
      chatJid,
      id: key.id,
      fromMe,
      senderJid,
      timestamp: toNumber(msg.messageTimestamp as number) || Math.floor(Date.now() / 1000),
      type: typeName,
      text: textOf(content),
      quotedId: quotedIdOf(content),
    },
  };
}
