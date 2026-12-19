import pino from 'pino';

// stdout belongs to the MCP protocol, so every log line goes to stderr.
export function createLogger(level: string) {
  return pino({ level }, pino.destination(2));
}

export type Logger = ReturnType<typeof createLogger>;
