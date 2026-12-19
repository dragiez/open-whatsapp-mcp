import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export interface Config {
  /** Folder for the session, message database and audit log. */
  dataDir: string;
  /** When true, no tool can send anything. */
  readOnly: boolean;
  /** If set, messages can only be sent to these phone numbers or JIDs. */
  allowedRecipients: string[] | null;
  /** Max messages the AI may send per rolling hour. 0 means no limit. */
  maxSendsPerHour: number;
  /** IANA time zone used when showing timestamps. */
  timeZone: string;
  logLevel: string;
}

const truthy = (v: string | undefined) => !!v && ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());

export function loadConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = []): Config {
  const flag = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };

  const dataDir = resolve(flag('data-dir') ?? env.WHATSAPP_MCP_DIR ?? join(homedir(), '.open-whatsapp-mcp'));

  const allowRaw = flag('allow') ?? env.WHATSAPP_MCP_ALLOW;
  const allowedRecipients = allowRaw
    ? allowRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : null;

  const maxRaw = flag('max-sends-per-hour') ?? env.WHATSAPP_MCP_MAX_SENDS_PER_HOUR;
  const maxSendsPerHour = maxRaw === undefined ? 30 : Math.max(0, Number.parseInt(maxRaw, 10) || 0);

  return {
    dataDir,
    readOnly: argv.includes('--read-only') || truthy(env.WHATSAPP_MCP_READ_ONLY),
    allowedRecipients,
    maxSendsPerHour,
    timeZone: flag('tz') ?? env.WHATSAPP_MCP_TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    logLevel: argv.includes('--debug') ? 'debug' : (env.WHATSAPP_MCP_LOG_LEVEL ?? 'warn'),
  };
}
