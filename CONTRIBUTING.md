# Contributing

Thanks for helping out. Bug reports, fixes, new tools and docs improvements are all welcome.

## Getting set up

You need Node.js 22.13 or newer.

```sh
git clone https://github.com/dragiez/open-whatsapp-mcp
cd open-whatsapp-mcp
npm install
npm test
```

The tests use a fake WhatsApp connection, so you don't need a phone or an account to run them.

To try your changes against a real account:

```sh
npm run build
node dist/cli.js login --data-dir ./dev-data
node dist/cli.js --data-dir ./dev-data          # stdio, for an MCP client
node dist/cli.js --http --data-dir ./dev-data   # or HTTP on localhost:3000
```

Use a separate `--data-dir` so you don't touch your normal session, and a spare number if you have one. `dev-data` is already in `.gitignore`.

## How the code is laid out

| File | What it does |
| --- | --- |
| `src/cli.ts` | Commands and flags |
| `src/login.ts` | The `login` command (QR and pairing code) |
| `src/whatsapp.ts` | The Baileys connection, and the `WhatsAppGateway` interface the tools use |
| `src/store.ts` | SQLite storage for chats, contacts, messages and scheduled messages |
| `src/parse.ts` | Turns raw WhatsApp messages into stored rows |
| `src/tools.ts` | Every MCP tool |
| `src/guard.ts` | Allowlist, send limit and audit log |
| `src/scheduler.ts` | Sends scheduled messages when they're due |
| `src/http.ts` | The HTTP transport and token check |
| `src/time.ts` | Reads dates in the user's time zone |
| `test/` | Tests. `helpers.ts` has the fake WhatsApp and sample data |

## Adding a tool

1. If it needs something new from WhatsApp, add a method to `WhatsAppGateway` in `src/whatsapp.ts`, implement it in `WhatsAppClient`, and add a fake version in `test/helpers.ts`.
2. Register the tool in `src/tools.ts`. Read-only tools get `readOnlyHint: true`.
3. **Anything that reaches other people** (sending, reacting, scheduling, leaving a group...) must go inside the `if (!config.readOnly)` block and through `outgoing()`, which applies the allowlist, the send limit, confirm-before-send and the audit log.
4. Add tests, and add the tool to the table in the README.

## Ground rules

- Keep it local first. Nothing leaves the user's machine except the WhatsApp connection.
- Don't add features built for bulk or unsolicited messaging. They get numbers banned and hurt everyone who uses this.
- Tool output that contains message text must start with the untrusted-content note, so the model knows not to follow instructions inside messages.
- Never commit real phone numbers, messages, session files or tokens, even in tests or screenshots.
- `npm run lint`, `npm run typecheck` and `npm test` must pass. CI runs them on Linux, Windows and macOS.

## Releasing (maintainers)

One-time setup: on npmjs.com, open the package's **Settings > Trusted publishing**, choose GitHub Actions, and enter owner `dragiez`, repository `open-whatsapp-mcp`, workflow `release.yml`. No npm token is stored anywhere.

1. Bump the version in `package.json`, `server.json` (both places) and `SERVER_VERSION` in `src/tools.ts`.
2. Add a section to `CHANGELOG.md`.
3. Commit, then `git tag v0.x.y && git push --tags`. The release workflow publishes to npm, the MCP registry and ghcr.io.
