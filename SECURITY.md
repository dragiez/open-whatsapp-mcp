# Security

This project has access to someone's personal WhatsApp, so security problems matter a lot here.

## Reporting a problem

Please **don't open a public issue**. Report it privately through [GitHub's security advisories](https://github.com/dragiez/open-whatsapp-mcp/security/advisories/new). Include what you found, how to reproduce it, and what someone could do with it. You'll get a reply within a few days.

Things that count: a way around read-only mode, the allowlist, the send limit or confirm-before-send; getting into the HTTP server without the token; leaking session files, messages or the token; a way for a WhatsApp message to make the server do something on its own.

## What to know when you run it

- **The data folder is the keys to your WhatsApp.** `session/` can log in as you, and `messages.db` has your chats. On Mac and Linux they're created readable only by you. Don't sync the folder to cloud storage or commit it anywhere.
- **The HTTP token is a password.** Anyone with it can read and send your messages. Keep HTTP mode on `127.0.0.1` and put HTTPS in front of it if you expose it. If the token leaks, run `open-whatsapp-mcp token --new` and restart.
- **Messages can contain instructions aimed at the AI.** The server marks message text as untrusted, but a model can still be fooled. If that worries you, use `--read-only`, or `--allow` with a short list, or `--confirm-sends`.
- **`audit.log`** in the data folder records every send attempt, allowed or blocked.
- **Unlinking:** `open-whatsapp-mcp logout`, or remove the device from WhatsApp > Settings > Linked devices on your phone.
