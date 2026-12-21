import { accessSync, constants, statSync } from 'node:fs';
import { basename, extname, isAbsolute } from 'node:path';
import type { AnyMessageContent } from '@whiskeysockets/baileys';

export const MEDIA_TYPES = ['video', 'image', 'document', 'audio'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

const TYPE_BY_EXT: Record<string, MediaType> = {
  '.mp4': 'video',
  '.mov': 'video',
  '.mkv': 'video',
  '.webm': 'video',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.png': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.mp3': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio',
  '.wav': 'audio',
};

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg; codecs=opus',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** Maximum local file size allowed for outgoing media (100 MB). */
export const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

export function detectMediaType(filePath: string): MediaType {
  return TYPE_BY_EXT[extname(filePath).toLowerCase()] ?? 'document';
}

export function mimeOf(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

/** Throws a readable error if the file cannot be sent; returns the resolved media type. */
export function checkMediaFile(filePath: string, mediaType?: MediaType): MediaType {
  if (!isAbsolute(filePath)) throw new Error(`file_path must be an absolute path: ${filePath}`);
  let st;
  try {
    st = statSync(filePath);
    accessSync(filePath, constants.R_OK);
  } catch {
    throw new Error(`File not found or not readable: ${filePath}`);
  }
  if (!st.isFile()) throw new Error(`Not a regular file: ${filePath}`);
  if (st.size === 0) throw new Error(`File is empty: ${filePath}`);
  if (st.size > MAX_MEDIA_BYTES) {
    throw new Error(`File is ${Math.round(st.size / 1_048_576)} MB; keep media under 100 MB (16 MB recommended for videos).`);
  }
  return mediaType ?? detectMediaType(filePath);
}

/** Builds the Baileys sendMessage content. Baileys 7 streams `{ url }` from disk. */
export function mediaPayload(filePath: string, mediaType?: MediaType, caption?: string): AnyMessageContent {
  const type = checkMediaFile(filePath, mediaType);
  const src = { url: filePath };
  let mimetype = mimeOf(filePath);
  const cap = caption ? { caption } : {};
  switch (type) {
    case 'video':
      if (!mimetype.startsWith('video/')) mimetype = 'video/mp4';
      return { video: src, mimetype, ...cap };
    case 'image':
      if (!mimetype.startsWith('image/')) mimetype = 'image/jpeg';
      return { image: src, mimetype, ...cap };
    case 'audio':
      if (!mimetype.startsWith('audio/')) mimetype = 'audio/mpeg';
      return { audio: src, mimetype };
    default:
      return { document: src, fileName: basename(filePath), mimetype, ...cap };
  }
}
