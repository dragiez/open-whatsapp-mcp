<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.png">
  <img src="docs/assets/banner.png" width="100%" alt="open-whatsapp-mcp | Your WhatsApp, inside Claude.">
</picture>

Read, search, and send WhatsApp messages from your own account in Claude, Cursor, or any other MCP client.

[![CI](https://github.com/dragiez/open-whatsapp-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/dragiez/open-whatsapp-mcp/actions/workflows/ci.yml)
![Node.js 22.13 or newer](https://img.shields.io/badge/Node.js-22.13%2B-176548)
![MIT license](https://img.shields.io/badge/license-MIT-6244b8)

> What did the uni group decide about the deadline?
>
> Find the message with the door code for the rehearsal room.
>
> Tell the house chat I’ll pick up milk on my way home.

![Illustration of Claude using list_chats and get_messages to find the uni group's Friday deadline](docs/assets/demo-mockup.png)
<!-- TODO: replace with a real screen recording (demo.gif) -->

## Why this one

- Run it with `npx`. Skip the clone, Go bridge build, and Python setup.
- One TypeScript process handles WhatsApp and MCP. Your client starts it for you.
- Messages live in local SQLite. Node ships `node:sqlite`, so there's no database driver to compile.
- Your phone keeps buzzing. It links as a quiet device, so it doesn't mark you online or swallow your notifications.
- Just here to catch up? Start with [read-only mode](#safety-settings) and the client never sees a send tool.

## Quick start

You'll need **Node.js 22.13+** and WhatsApp on your phone.

### 1. Link your phone

```sh
npx open-whatsapp-mcp login
```

A QR code shows up in your terminal. On your phone, open **WhatsApp > Settings > Linked devices > Link a device** and scan it. If the QR is cut off, make the terminal window bigger.

![Linking in three steps. Run login, a QR code appears, then scan it from Linked devices on your phone.](docs/assets/pairing.png)

**Can't scan?** Use a pairing code instead: `npx open-whatsapp-mcp login --code`. Type your number, then on your phone pick **Link with phone number instead** and enter the 8-character code. Some accounts refuse pairing codes and show "Couldn't link device". If that happens, go back to the QR.

### 2. Pick one client

**Claude Desktop** · Open [the desktop config](https://modelcontextprotocol.io/docs/develop/connect-local-servers) and add this to `claude_desktop_config.json`. If you already have an `mcpServers` section, add just the `whatsapp` entry. Restart Claude Desktop.

```json
{
  "mcpServers": {
    "whatsapp": { "command": "npx", "args": ["-y", "open-whatsapp-mcp"] }
  }
}
```

**Claude Code** · `--scope user` makes it available in every project. Leave it off to add it to the current project only ([docs](https://code.claude.com/docs/en/mcp)).

```sh
claude mcp add --scope user whatsapp -- npx -y open-whatsapp-mcp
```

**Cursor** · Add this to `~/.cursor/mcp.json` for all projects, or `.cursor/mcp.json` for one project ([docs](https://cursor.com/docs/mcp)).

```json
{
  "mcpServers": {
    "whatsapp": { "command": "npx", "args": ["-y", "open-whatsapp-mcp"] }
  }
}
```

Try asking “Which WhatsApp chats were active today?”

## Tools

| Tool | What it does |
| --- | --- |
| `whatsapp_status` | Check the WhatsApp connection. |
| `list_chats` | List chats so you can pick a conversation. |
| `get_messages` | Read messages from one chat. |
| `search_messages` | Find text in stored messages. |
| `search_contacts` | Look up a contact. |
| `send_message` | Send a text from your account. |

## Safety settings

Add these to `args` in your client config, or set the environment variable instead.

| Flag | Env var | Effect |
| --- | --- | --- |
| `--read-only` | `WHATSAPP_MCP_READ_ONLY=1` | Removes `send_message` from the tool list entirely. |
| `--allow 923001234567,120363...@g.us` | `WHATSAPP_MCP_ALLOW` | Only these numbers or chat ids can receive messages. Comma separated. |
| `--max-sends-per-hour 10` | `WHATSAPP_MCP_MAX_SENDS_PER_HOUR` | Caps sends per hour. Defaults to 30. `0` turns the cap off. |
| `--tz Asia/Karachi` | `WHATSAPP_MCP_TZ` | Time zone for timestamps. Defaults to your system's. |
| `--data-dir ~/wa` | `WHATSAPP_MCP_DIR` | Where the session, messages and audit log live. Defaults to `~/.open-whatsapp-mcp`. |

Two things are always on: every send attempt, allowed or blocked, goes into `audit.log` in the data folder, and message text is labelled as untrusted so the model can tell chat content apart from your instructions.

For read-only access, use this config in Claude Desktop or Cursor.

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

## How it works

![WhatsApp connects through Baileys to a local SQLite store. Messages sent from Claude or Cursor pass through safety checks before reaching WhatsApp.](docs/assets/how-it-works.svg)

The server links as a quiet device. It sets Baileys' `markOnlineOnConnect` option to `false`, so connecting doesn't mark you online and silence notifications on your phone.

## Other commands

```sh
npx open-whatsapp-mcp status   # is it linked, and how much is stored
npx open-whatsapp-mcp logout   # unlink this device and delete the session
npx open-whatsapp-mcp --help
```

## Good to know

- **History has gaps.** You get the history WhatsApp syncs when you first link, plus messages received while the server is running. A search can miss messages you can see on your phone.
- **One connection per data folder.** Close the first client before starting another with the same folder.
- **Keep the data folder private.** It holds your session and message history. Keep it out of Git. Messages returned by tools are also visible to your MCP client.
- **This is an unofficial integration.** It's unaffiliated with WhatsApp or Meta. Bulk messaging can get your number banned.

## Roadmap

- [ ] Media and voice notes
- [ ] Remote HTTP mode for a VPS
- [ ] Docker
- [ ] Scheduled messages
- [ ] Group tools
- [ ] Optional confirmation before sending

## Contributing

For bugs, include your Node version, MCP client, and steps to reproduce. Replace private messages and phone numbers with made-up examples. Never attach your session files or pairing code.

## Development

```sh
git clone https://github.com/dragiez/open-whatsapp-mcp
cd open-whatsapp-mcp
npm install
npm test          # uses a fake WhatsApp connection, no phone needed
npm run lint
npm run build
```

## License

MIT

