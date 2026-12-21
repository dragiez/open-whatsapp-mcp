<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.png">
  <img src="docs/assets/banner.png" width="100%" alt="open-whatsapp-mcp | Your WhatsApp, inside Claude.">
</picture>

Read, search, and send WhatsApp messages from your own account in Claude, Cursor, or any other MCP client. Look at photos, schedule messages, and run it 24/7 on a server if you want.

[![npm](https://img.shields.io/npm/v/open-whatsapp-mcp)](https://www.npmjs.com/package/open-whatsapp-mcp)
[![CI](https://github.com/dragiez/open-whatsapp-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/dragiez/open-whatsapp-mcp/actions/workflows/ci.yml)
![Node.js 22.13 or newer](https://img.shields.io/badge/Node.js-22.13%2B-176548)
![MIT license](https://img.shields.io/badge/license-MIT-6244b8)

> What did the uni group decide about the deadline?
>
> Find the message with the door code for the rehearsal room.
>
> Tell the house chat I’ll pick up milk on my way home.
>
> What's in the photo Sara sent this morning?
>
> Remind the team at 9am tomorrow that the demo is at 11.

![Illustration of Claude using list_chats and get_messages to find the uni group's Friday deadline](docs/assets/demo-mockup.png)
<!-- TODO: replace with a real screen recording (demo.gif) -->

## Why this one

- Run it with `npx`. Skip the clone, Go bridge build, and Python setup.
- One TypeScript process handles WhatsApp and MCP. Your client starts it for you.
- Messages live in local SQLite. Node ships `node:sqlite`, so there's no database driver to compile.
- Your phone keeps buzzing. It links as a quiet device, so it doesn't mark you online or swallow your notifications.
- Just here to catch up? Start with [read-only mode](#safety-settings) and the client never sees a send tool.
- Want it always on? [HTTP mode and Docker](#always-on-mode) keep it connected on a server, so nothing gets missed while your laptop is off.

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

On native Windows, wrap it in `cmd /c`: `claude mcp add --scope user whatsapp -- cmd /c npx -y open-whatsapp-mcp`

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

**Reading**

| Tool | What it does |
| --- | --- |
| `whatsapp_status` | Connection, linked account, what's stored, and which safety settings are on. |
| `list_chats` | Recent chats with the last message and unread count. Filter by name, unread or groups. |
| `get_messages` | Read one chat in order, from a date, or page further back. |
| `search_messages` | Find text across all chats or in one. |
| `search_contacts` | Find a person or group by name or number. |
| `get_group_info` | A group's description, members and admins. |
| `download_media` | Save a photo, video, voice note, sticker or document. Photos under 1.5 MB are shown to the model too, so it can tell you what's in them. |

**Sending** (all of these disappear in read-only mode)

| Tool | What it does |
| --- | --- |
| `send_message` | Send a text, optionally as a reply. |
| `send_media` | Send a local image, video, audio file or document, with an optional caption or reply. |
| `react_to_message` | Add or remove an emoji reaction. |
| `schedule_message` | Send a text or local media file later. Times are read in your time zone. |
| `list_scheduled_messages` | See what's waiting to go out. |
| `cancel_scheduled_message` | Cancel one before it's sent. |

Scheduled messages only go out while the server is running, so they work best with [always-on mode](#always-on-mode). If the server was off for more than six hours past the send time, the message is skipped instead of arriving late and out of context.

## Safety settings

Add these to `args` in your client config, or set the environment variable instead.

| Flag | Env var | Effect |
| --- | --- | --- |
| `--read-only` | `WHATSAPP_MCP_READ_ONLY=1` | Removes every tool that sends, reacts or schedules. |
| `--allow 923001234567,120363...@g.us` | `WHATSAPP_MCP_ALLOW` | Only these numbers or chat ids can receive messages. Comma separated. |
| `--max-sends-per-hour 10` | `WHATSAPP_MCP_MAX_SENDS_PER_HOUR` | Caps sends per hour. Defaults to 30. `0` turns the cap off. |
| `--confirm-sends` | `WHATSAPP_MCP_CONFIRM_SENDS=1` | Your client asks you to approve each message before it goes out. Needs a client that supports MCP elicitation. If yours doesn't, sending is refused rather than done without asking. |
| `--tz Asia/Karachi` | `WHATSAPP_MCP_TZ` | Time zone for timestamps. Defaults to your system's. |
| `--data-dir ~/wa` | `WHATSAPP_MCP_DIR` | Where the session, messages and audit log live. Defaults to `~/.open-whatsapp-mcp`. |
| `--media-dir ~/wa-media` | `WHATSAPP_MCP_MEDIA_DIR` | Where downloaded media goes. Defaults to `media/` inside the data folder. |

The allowlist and send limit apply to everything that reaches other people: messages, reactions and scheduled messages.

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

## Always-on mode

By default your MCP client starts the server when it needs it, so messages that arrive while it's closed aren't saved. HTTP mode runs it as a normal server instead. Put it on a VPS or a home server and it stays connected 24/7.

```sh
npx open-whatsapp-mcp login            # once, if you haven't
npx open-whatsapp-mcp --http           # http://127.0.0.1:3000/mcp
npx open-whatsapp-mcp token            # the token clients need
```

Every request needs the token, either as `Authorization: Bearer <token>` or in the URL as `/mcp/<token>`. A token is generated on first start and saved in the data folder. `token --new` makes a fresh one if it ever leaks. `/health` needs no token and only reports whether it's connected.

**Connect Claude Code to it:**

```sh
claude mcp add --scope user --transport http whatsapp http://127.0.0.1:3000/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

**Use it from Claude on the web or your phone:** put HTTPS in front of it (see below) and add a custom connector with the URL `https://your-domain/mcp/YOUR_TOKEN`. Treat that URL like a password.

### Docker

```sh
git clone https://github.com/dragiez/open-whatsapp-mcp && cd open-whatsapp-mcp
docker compose run --rm -it whatsapp login     # scan the QR once
docker compose up -d
docker compose run --rm whatsapp token
```

Or skip the clone and use the published image: `ghcr.io/dragiez/open-whatsapp-mcp`. Settings go in the `environment:` section of `docker-compose.yml`, using the env vars from the table above. The port only listens on `127.0.0.1`, so it isn't open to the internet by itself.

### HTTPS

The simplest way is [Caddy](https://caddyserver.com), which gets a certificate for you. Point a domain at your server and use this `Caddyfile`:

```
wa.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Don't expose plain HTTP to the internet. The token would travel unencrypted.

## How it works

![WhatsApp connects through Baileys to a local SQLite store. Messages sent from Claude or Cursor pass through safety checks before reaching WhatsApp.](docs/assets/how-it-works.svg)

The server links as a quiet device. It sets Baileys' `markOnlineOnConnect` option to `false`, so connecting doesn't mark you online and silence notifications on your phone.

## Other commands

```sh
npx open-whatsapp-mcp status        # is it linked, and how much is stored
npx open-whatsapp-mcp token [--new] # show or replace the HTTP token
npx open-whatsapp-mcp logout        # unlink this device and delete the session
npx open-whatsapp-mcp --help        # every option
```

## Good to know

- **History has gaps.** You get the history WhatsApp syncs when you first link, plus messages received while the server is running. A search can miss messages you can see on your phone. Always-on mode closes most of the gap.
- **Media from before you upgraded.** Photos and files can only be downloaded if they arrived while running 0.2.0 or later.
- **One connection per data folder.** Close the first client before starting another with the same folder. If you use always-on mode, point all your clients at the HTTP server instead of starting more copies.
- **Keep the data folder private.** It holds your session and message history. Keep it out of Git. Messages returned by tools are also visible to your MCP client.
- **This is an unofficial integration.** It's unaffiliated with WhatsApp or Meta. Bulk messaging can get your number banned.

## Roadmap

- [x] Media downloads, with photos shown to the model
- [x] Always-on HTTP mode for a VPS
- [x] Docker
- [x] Scheduled messages
- [x] Group info
- [x] Optional confirmation before sending
- [ ] Voice note transcription
- [ ] Sending photos and files
- [ ] Mark chats as read
- [ ] More than one WhatsApp account

Want one of these, or something else? [Open an issue](https://github.com/dragiez/open-whatsapp-mcp/issues/new/choose).

## Contributing

Bug reports and PRs are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how the code is laid out and how to add a tool. For bugs, use the issue template and run the failing command with `--debug`. Replace private messages and phone numbers with made-up examples, and never attach your session files or token.

Found a security problem? Please report it privately. See [SECURITY.md](SECURITY.md).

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

