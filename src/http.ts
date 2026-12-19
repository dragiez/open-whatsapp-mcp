import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Config } from './config.js';
import type { Logger } from './logger.js';
import { createServer as createMcpServer, SERVER_NAME, SERVER_VERSION, type ToolDeps } from './tools.js';

const MAX_BODY = 4 * 1024 * 1024;

/** The token from config, or the saved one, or a new one saved for next time. */
export function loadToken(config: Config): { token: string; generated: boolean } {
  if (config.http.token) return { token: config.http.token, generated: false };
  const file = join(config.dataDir, 'http-token');
  if (existsSync(file)) return { token: readFileSync(file, 'utf8').trim(), generated: false };
  const token = randomBytes(24).toString('base64url');
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return { token, generated: true };
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Body is not valid JSON'), { status: 400 });
  }
}

/**
 * Streamable HTTP, stateless: every request gets a fresh MCP server over the shared WhatsApp
 * connection and store. The token can be sent as `Authorization: Bearer <token>` or put in
 * the path as `/mcp/<token>` for clients that only take a URL (like custom connectors).
 */
export function startHttpServer(deps: ToolDeps & { log: Logger }, token: string): Promise<Server> {
  const { config, log, wa } = deps;

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (url.pathname === '/health') {
      return json(res, 200, { ok: true, name: SERVER_NAME, version: SERVER_VERSION, whatsapp: wa.status().state });
    }

    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    if (!m) return json(res, 404, { error: 'Not found. The MCP endpoint is /mcp' });

    const header = req.headers.authorization ?? '';
    const given = m[1] ?? (header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '');
    if (!given || !sameToken(given, token)) {
      log.warn({ ip: req.socket.remoteAddress }, 'rejected HTTP request with a missing or wrong token');
      return json(res, 401, { error: 'Missing or wrong token' });
    }

    if (req.method !== 'POST') {
      // Stateless server: no standalone event stream and no sessions to delete.
      res.writeHead(405, { allow: 'POST' }).end();
      return;
    }

    let body: unknown;
    try {
      body = await readBody(req);
    } catch (e) {
      return json(res, (e as { status?: number }).status ?? 400, { error: (e as Error).message });
    }

    const mcp = createMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      log.error({ err: e }, 'error handling MCP request');
      if (!res.headersSent) json(res, 500, { error: 'Internal error' });
    }
  };

  const server = createHttpServer((req, res) => void handler(req, res));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.http.port, config.http.host, () => resolve(server));
  });
}
