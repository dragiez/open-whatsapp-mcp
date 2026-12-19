# Changelog

## 0.2.0

### New
- **Always-on HTTP mode.** `open-whatsapp-mcp --http` runs it as a server, so it can stay connected 24/7 on a VPS and keep saving messages when your laptop is off. Protected by a token, sent as a Bearer header or in the URL (`/mcp/<token>`). `/health` for monitoring.
- **Docker.** A Dockerfile and `docker-compose.yml`. Images are published to `ghcr.io/dragiez/open-whatsapp-mcp`.
- **`download_media`** saves photos, videos, voice notes, stickers and documents. Photos under 1.5 MB are also shown to the model so it can describe them.
- **`get_group_info`** shows a group's description, members and admins.
- **`react_to_message`** adds or removes an emoji reaction.
- **Scheduled messages:** `schedule_message`, `list_scheduled_messages`, `cancel_scheduled_message`. Messages more than six hours late (because the server was off) are not sent.
- **`--confirm-sends`** asks you to approve every send through your MCP client.
- **`token`** command shows or regenerates the HTTP token. **`--version`**.
- Dates like `2026-12-20 09:00` are read in your time zone (`--tz`), not the server's.

### Changed
- `login` shows a QR code by default. Use `login --code` for a pairing code.
- The audit log now records reactions and scheduled sends too.
- The data folder, session and database are created readable only by you (Mac and Linux).
- CI runs on Linux, Windows and macOS, and builds and starts the Docker image.

### Upgrading
Your existing session and messages keep working. The database is upgraded automatically on first start. Photos and files received before 0.2.0 can't be downloaded, because the details needed weren't saved yet.

## 0.1.0

First release: link with a pairing code or QR, list chats, read and search messages, find contacts, send messages, read-only mode, send allowlist, hourly send limit and audit log.
