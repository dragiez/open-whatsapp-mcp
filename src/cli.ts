#!/usr/bin/env node
// node:sqlite prints an "experimental" warning on every start. It's harmless and
// clutters the MCP client's logs, so drop just that one.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === 'string' ? warning : warning?.message;
  if (text?.includes('SQLite is an experimental feature')) return;
  return (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const HELP = `open-whatsapp-mcp: use your WhatsApp from Claude and other MCP clients

Usage:
  open-whatsapp-mcp login                                 Link your WhatsApp by scanning a QR code (one time)
  open-whatsapp-mcp login --code [--phone 923001234567]   Link with a pairing code instead of a QR
  open-whatsapp-mcp                                       Run the MCP server over stdio (what desktop apps use)
  open-whatsapp-mcp --http                                Run it always-on over HTTP (for a server or VPS)
  open-whatsapp-mcp token [--new]                         Show the HTTP token, or make a new one
  open-whatsapp-mcp status                                Show what is linked and stored
  open-whatsapp-mcp logout                                Unlink and delete the local session

Safety:
  --read-only                  WHATSAPP_MCP_READ_ONLY=1         No tool can send, react or schedule
  --allow <list>               WHATSAPP_MCP_ALLOW               Only these numbers / chat ids can receive (comma separated)
  --max-sends-per-hour <n>     WHATSAPP_MCP_MAX_SENDS_PER_HOUR  Send limit, default 30, 0 = no limit
  --confirm-sends              WHATSAPP_MCP_CONFIRM_SENDS=1     Ask you to approve every send (client must support it)

HTTP mode:
  --port <n>                   WHATSAPP_MCP_PORT                Default 3000
  --host <addr>                WHATSAPP_MCP_HOST                Default 127.0.0.1. Use 0.0.0.0 in Docker
  --token <secret>             WHATSAPP_MCP_TOKEN               Default: generated once and saved in the data folder

Other:
  --data-dir <path>            WHATSAPP_MCP_DIR                 Session, messages and logs (default ~/.open-whatsapp-mcp)
  --media-dir <path>           WHATSAPP_MCP_MEDIA_DIR           Downloaded media (default <data-dir>/media)
  --tz <zone>                  WHATSAPP_MCP_TZ                  Time zone for dates, e.g. Asia/Karachi
  --debug                      WHATSAPP_MCP_LOG_LEVEL=debug     Detailed logs, for finding connection problems
  --version
`;

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'serve';

  if (argv.includes('--help') || argv.includes('-h') || command === 'help') {
    process.stderr.write(HELP);
    return;
  }
  const { SERVER_VERSION } = await import('./tools.js');
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }

  const { mkdirSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { loadConfig } = await import('./config.js');
  const { createLogger } = await import('./logger.js');
  const { Store } = await import('./store.js');
  const { WhatsAppClient } = await import('./whatsapp.js');

  const config = loadConfig(process.env, argv);
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const log = createLogger(config.logLevel);

  if (command === 'token') {
    const { loadToken } = await import('./http.js');
    if (argv.includes('--new')) rmSync(join(config.dataDir, 'http-token'), { force: true });
    const { token } = loadToken(config);
    process.stdout.write(`${token}\n`);
    if (config.http.token) process.stderr.write('(this comes from --token / WHATSAPP_MCP_TOKEN, not the saved file)\n');
    return;
  }

  const store = new Store(join(config.dataDir, 'messages.db'));
  const wa = new WhatsAppClient(config, store, log);

  if (command === 'login') {
    const { runLogin } = await import('./login.js');
    await runLogin(argv, wa, store);
    return;
  }

  if (command === 'logout') {
    if (wa.isRegistered) {
      await wa.start({ mode: 'serve' });
      await new Promise((r) => setTimeout(r, 4000));
    }
    await wa.logout();
    process.stderr.write('Logged out and removed the local session. Your stored messages are still in messages.db; delete the data folder to remove them.\n');
    process.exit(0);
  }

  if (command === 'status') {
    const s = store.stats();
    process.stderr.write([
      `Version: ${SERVER_VERSION}`,
      `Data folder: ${config.dataDir}`,
      `Linked: ${wa.isRegistered ? 'yes' : 'no (run login)'}`,
      `Stored: ${s.chats} chats, ${s.contacts} contacts, ${s.messages} messages`,
      `Scheduled messages waiting: ${store.listScheduled().length}`,
      '',
    ].join('\n'));
    return;
  }

  if (command !== 'serve') {
    process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
    process.exit(1);
  }

  const { SendGuard } = await import('./guard.js');
  const { startScheduler } = await import('./scheduler.js');
  const guard = new SendGuard(config.allowedRecipients, config.maxSendsPerHour, join(config.dataDir, 'audit.log'));
  const deps = { config, store, wa, guard };

  const shutdownFns: (() => unknown)[] = [];
  const shutdown = async () => {
    for (const fn of shutdownFns) await fn();
    await wa.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (argv.includes('--http')) {
    const { loadToken, startHttpServer } = await import('./http.js');
    const { token, generated } = loadToken(config);
    const server = await startHttpServer({ ...deps, log }, token);
    shutdownFns.push(() => new Promise((r) => server.close(r)));
    const where = `http://${config.http.host === '0.0.0.0' ? 'localhost' : config.http.host}:${config.http.port}`;
    process.stderr.write([
      `open-whatsapp-mcp ${SERVER_VERSION} is running over HTTP.`,
      `  MCP endpoint: ${where}/mcp   (send "Authorization: Bearer <token>")`,
      `  or:           ${where}/mcp/<token>`,
      `  Health:       ${where}/health`,
      generated ? `  A new token was saved to ${join(config.dataDir, 'http-token')}. Show it any time with: open-whatsapp-mcp token` : `  Token: run "open-whatsapp-mcp token" to see it.`,
      '',
    ].join('\n'));
  } else {
    const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
    const { createServer } = await import('./tools.js');
    await createServer(deps).connect(new StdioServerTransport());
    process.stdin.on('close', shutdown);
    log.info({ dataDir: config.dataDir, readOnly: config.readOnly }, 'MCP server ready on stdio');
  }

  await wa.start({ mode: 'serve' });
  if (wa.status().state === 'not_logged_in') {
    log.warn('WhatsApp is not linked. Run `open-whatsapp-mcp login` first.');
  }
  shutdownFns.push(startScheduler({ ...deps, log }));
}

main().catch((e) => {
  process.stderr.write(`Fatal: ${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
