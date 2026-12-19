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
  npx open-whatsapp-mcp login                                 Link your WhatsApp by scanning a QR code (one time)
  npx open-whatsapp-mcp login --code [--phone 923001234567]   Link with a pairing code instead of a QR
  npx open-whatsapp-mcp                                       Run the MCP server (stdio)
  npx open-whatsapp-mcp logout                                Unlink and delete the local session
  npx open-whatsapp-mcp status                                Show what is stored locally

Options (or environment variables):
  --data-dir <path>            WHATSAPP_MCP_DIR                 Where session + messages live (default ~/.open-whatsapp-mcp)
  --read-only                  WHATSAPP_MCP_READ_ONLY=1         Disable sending completely
  --allow <list>               WHATSAPP_MCP_ALLOW               Only allow sending to these numbers / chat ids (comma separated)
  --max-sends-per-hour <n>     WHATSAPP_MCP_MAX_SENDS_PER_HOUR  Send limit, default 30, 0 = no limit
  --tz <zone>                  WHATSAPP_MCP_TZ                  Time zone for timestamps, e.g. Asia/Karachi
  --debug                      WHATSAPP_MCP_LOG_LEVEL=debug     Print detailed connection logs (to find login problems)
`;

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : 'serve';

  if (argv.includes('--help') || argv.includes('-h') || command === 'help') {
    process.stderr.write(HELP);
    return;
  }

  const { mkdirSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { loadConfig } = await import('./config.js');
  const { createLogger } = await import('./logger.js');
  const { Store } = await import('./store.js');
  const { WhatsAppClient } = await import('./whatsapp.js');

  const config = loadConfig(process.env, argv);
  mkdirSync(config.dataDir, { recursive: true });
  const log = createLogger(config.logLevel);
  const store = new Store(join(config.dataDir, 'messages.db'));
  const wa = new WhatsAppClient(config, store, log);

  if (command === 'login') {
    const { runLogin } = await import('./login.js');
    await runLogin(argv, wa, store);
    return;
  }

  if (command === 'logout') {
    if (wa.isRegistered) {
      await wa.start({ mode: 'serve', onOpen: () => {} });
      await new Promise((r) => setTimeout(r, 4000));
    }
    await wa.logout();
    process.stderr.write('Logged out and removed the local session. Your stored messages are still in messages.db; delete the data folder to remove them.\n');
    process.exit(0);
  }

  if (command === 'status') {
    const s = store.stats();
    process.stderr.write(`Data folder: ${config.dataDir}\nLinked: ${wa.isRegistered ? 'yes' : 'no'}\nStored: ${s.chats} chats, ${s.contacts} contacts, ${s.messages} messages\n`);
    return;
  }

  if (command !== 'serve') {
    process.stderr.write(`Unknown command "${command}".\n\n${HELP}`);
    process.exit(1);
  }

  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
  const { createServer } = await import('./tools.js');
  const { SendGuard } = await import('./guard.js');

  const guard = new SendGuard(config.allowedRecipients, config.maxSendsPerHour, join(config.dataDir, 'audit.log'));
  const server = createServer({ config, store, wa, guard });
  await server.connect(new StdioServerTransport());
  log.info({ dataDir: config.dataDir, readOnly: config.readOnly }, 'MCP server ready on stdio');

  await wa.start({ mode: 'serve' });
  if (wa.status().state === 'not_logged_in') {
    log.warn('WhatsApp is not linked. Run `npx open-whatsapp-mcp login` first.');
  }

  const shutdown = async () => {
    await wa.stop();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.stdin.on('close', shutdown);
}

main().catch((e) => {
  process.stderr.write(`Fatal: ${e instanceof Error ? e.stack : String(e)}\n`);
  process.exit(1);
});
