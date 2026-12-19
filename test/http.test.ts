import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { loadConfig } from '../src/config.js';
import { SendGuard } from '../src/guard.js';
import { startHttpServer } from '../src/http.js';
import { createLogger } from '../src/logger.js';
import { Store } from '../src/store.js';
import { FakeWhatsApp, seed } from './helpers.js';

const TOKEN = 'test-token-1234567890';
let base = '';
let close: () => Promise<void>;
const wa = new FakeWhatsApp();

before(async () => {
  const config = { ...loadConfig({ WHATSAPP_MCP_TZ: 'UTC' }, []), http: { port: 0, host: '127.0.0.1', token: TOKEN } };
  const store = new Store(':memory:');
  seed(store);
  const server = await startHttpServer({ config, store, wa, guard: new SendGuard(null, 0, null), log: createLogger('silent') }, TOKEN);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((r) => server.close(() => r()));
});
after(() => close());

async function connect(url: string, headers: Record<string, string> = {}) {
  const client = new Client({ name: 'http-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  return client;
}

test('health check works without a token and leaks nothing private', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.whatsapp, 'open');
  assert.ok(!JSON.stringify(body).includes('9233'), 'no phone numbers in the health check');
});

test('MCP requests without the right token are rejected', async () => {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
  assert.equal((await fetch(`${base}/mcp`, init)).status, 401);
  assert.equal((await fetch(`${base}/mcp`, { ...init, headers: { ...init.headers, authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await fetch(`${base}/mcp/wrong-token`, init)).status, 401);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('a real MCP client works with a bearer token', async () => {
  const client = await connect(`${base}/mcp`, { authorization: `Bearer ${TOKEN}` });
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(tools.includes('list_chats') && tools.includes('send_message'));
  const res = (await client.callTool({ name: 'search_messages', arguments: { query: 'deadline' } })) as { content: { text: string }[] };
  assert.match(res.content[0].text, /Assignment deadline moved to Friday/);
  await client.close();
});

test('the token can also go in the URL, for clients that only take a URL', async () => {
  const client = await connect(`${base}/mcp/${TOKEN}`);
  const res = (await client.callTool({ name: 'send_message', arguments: { to: '923001234567', text: 'over http' } })) as { isError?: boolean };
  assert.ok(!res.isError);
  assert.equal(wa.sent.at(-1)?.text, 'over http');
  await client.close();
});
