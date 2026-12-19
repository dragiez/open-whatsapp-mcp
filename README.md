# open-whatsapp-mcp

Use your WhatsApp from Claude, Cursor, or any other MCP client. Ask things like:

> "What did the uni group decide about the deadline?"
> "Summarise everything Ali sent me this week."
> "Reply to Sara and tell her I'll be 10 minutes late."

It's one `npx` command. No Go, no Python, no QR codes in a terminal, and nothing leaves your machine except the WhatsApp connection itself.

<!-- TODO: add demo.gif here -->

## Why this one

There are a few WhatsApp MCP servers already. Most need you to clone a repo, build a Go bridge, install a Python toolchain, and keep two processes running. This one is different:

- **One command.** `npx open-whatsapp-mcp login`, then add it to your client. That's it.
- **Pairing code login.** Type your number, enter an 8-character code on your phone. No QR scanning.
- **Safety built in.** Read-only mode, a send allowlist, an hourly send limit, and an audit log of every message the AI sends. Message contents are labelled as untrusted, so the model is told not to follow instructions hidden inside someone's message.
- **Doesn't steal your notifications.** It links as a quiet device, so your phone keeps buzzing like normal.
- **Local storage.** Messages go into a SQLite file on your own machine. Nothing to compile, it uses the database built into Node.

## Quick start

You need **Node.js 22.13 or newer**.

### 1. Link your WhatsApp (once)

```bash
npx open-whatsapp-mcp login
```

It asks for your number with country code (for example `923001234567`) and prints a code like `ABCD-EFGH`. On your phone, go to **WhatsApp > Settings > Linked devices > Link a device > Link with phone number instead** and type it in.

It then syncs your recent chats for up to a minute and exits.

Prefer a QR code? Run `npx open-whatsapp-mcp login --qr`.

### 2. Add it to your client

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "npx",
      "args": ["-y", "open-whatsapp-mcp"]
    }
  }
}
```

**Claude Code:**

```bash
claude mcp add whatsapp -- npx -y open-whatsapp-mcp
```

**Cursor** (`~/.cursor/mcp.json`): same JSON as Claude Desktop.

Restart the client and ask it to check your WhatsApp status.

## Tools

| Tool | What it does |
| --- | --- |
| `whatsapp_status` | Connection state, linked account, how much is stored, which safety settings are on |
| `list_chats` | Recent chats with last message, unread count, filters for groups or unread |
| `get_messages` | Read a chat in order, from a date, or page further back |
| `search_messages` | Search message text across all chats or one chat |
| `search_contacts` | Find a person or group by name or number |
| `send_message` | Send a text, optionally as a reply. Removed entirely in read-only mode |

## Safety settings

Pass these as flags in `args`, or as environment variables in your client config.

| Flag | Env var | Default | What it does |
| --- | --- | --- | --- |
| `--read-only` | `WHATSAPP_MCP_READ_ONLY=1` | off | The send tool doesn't exist at all |
| `--allow 923001234567,1203...@g.us` | `WHATSAPP_MCP_ALLOW` | anyone | Only these numbers or chats can receive messages |
| `--max-sends-per-hour 10` | `WHATSAPP_MCP_MAX_SENDS_PER_HOUR` | 30 | Stops a runaway agent from spamming. `0` turns it off |
| `--tz Asia/Karachi` | `WHATSAPP_MCP_TZ` | system | Time zone for timestamps |
| `--data-dir ~/wa` | `WHATSAPP_MCP_DIR` | `~/.open-whatsapp-mcp` | Where the session, database and audit log live |

Example, read-only:

```json
{
  "mcpServers": {
    "whatsapp": {
      "command": "npx",
      "args": ["-y", "open-whatsapp-mcp", "--read-only"]
    }
  }
}
```

Every send attempt (successful or blocked) is written to `audit.log` in the data folder.

## Good to know

- **History.** It stores what WhatsApp syncs when you first link, plus everything that arrives while the server is running. If your MCP client is closed, new messages aren't saved until it opens again. An always-on mode for a VPS is on the roadmap.
- **One connection per data folder.** Don't run two copies against the same folder at once.
- **This is unofficial.** It uses [Baileys](https://github.com/WhiskeySockets/Baileys), which talks to WhatsApp the same way WhatsApp Web does. It isn't affiliated with or endorsed by WhatsApp or Meta. Automated or bulk messaging can get a number banned, so use it for your own normal messaging, not marketing.
- **Your data stays local.** The session keys and messages are in the data folder. Treat it like a password. `npx open-whatsapp-mcp logout` unlinks the device and deletes the session.

## Other commands

```bash
npx open-whatsapp-mcp status   # is it linked, how much is stored
npx open-whatsapp-mcp logout   # unlink this device and delete the session
npx open-whatsapp-mcp --help
```

## Roadmap

- [ ] Images, voice notes and documents (download, plus voice note transcription)
- [ ] Remote mode over HTTP so it can run 24/7 on a server and work with Claude on the web and phone
- [ ] Docker image
- [ ] Scheduled messages
- [ ] Group tools (members, admins, mentions)
- [ ] Optional "ask before every send" confirmation

Ideas and PRs are welcome. Open an issue first for anything big.

## Development

```bash
git clone https://github.com/dragiez/open-whatsapp-mcp
cd open-whatsapp-mcp
npm install
npm test          # runs against a fake WhatsApp connection, no phone needed
npm run lint
npm run build
npm run dev -- login
```

## License

MIT
