import { createInterface } from 'node:readline/promises';
import type { Store } from './store.js';
import type { WhatsAppClient } from './whatsapp.js';

const out = (s: string) => process.stderr.write(`${s}\n`);

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function runLogin(argv: string[], wa: WhatsAppClient, store: Store) {
  if (wa.isRegistered) {
    out('This WhatsApp is already linked. Run `npx open-whatsapp-mcp logout` first if you want to link a different number.');
    process.exit(0);
  }

  // QR is the default because it links on every account. Pairing codes are opt-in:
  // some accounts accept the code and then refuse to finish linking.
  const useQr = !(argv.includes('--code') || argv.includes('--phone'));
  let phone: string | undefined;
  if (!useQr) {
    const i = argv.indexOf('--phone');
    phone = i >= 0 ? argv[i + 1] : undefined;
    if (!phone) {
      phone = await ask('Your WhatsApp number with country code (e.g. 923001234567): ');
    }
    phone = phone.replace(/\D/g, '');
    if (phone.length < 7 || phone.length > 15) {
      out('That does not look like a full phone number. Include the country code and no leading zero, e.g. 923001234567.');
      process.exit(1);
    }
  }

  wa.clearUnfinishedSession();
  out('Connecting to WhatsApp...');
  let historyCount = 0;
  let codeShown = false;
  let linked = false;
  const qrHint = () => {
    out('');
    out('If your phone said "Couldn\'t link device", some accounts just refuse pairing codes.');
    out('Press Ctrl+C, then run:  npx open-whatsapp-mcp login  and scan the QR code instead.');
    out('');
  };
  let finishTimer: NodeJS.Timeout | undefined;

  const finish = async () => {
    const s = store.stats();
    out(`\nDone. Stored ${s.chats} chats and ${s.messages} messages.`);
    out('You can now add the server to Claude. See the README for the config snippet.');
    await wa.stop();
    store.close();
    process.exit(0);
  };

  await wa.start({
    mode: 'login',
    phone,
    onPairingCode: (code) => {
      codeShown = true;
      out('');
      out(`  Your pairing code:  ${code}`);
      out('');
      out('  On your phone: WhatsApp > Settings > Linked devices > Link a device >');
      out('  "Link with phone number instead", then type the code above.');
      out('  If WhatsApp says it couldn\'t link, run `login` without --code and scan the QR instead.');
      out('');
    },
    onPairingError: (reason, attempt, willRetry) => {
      const hint = reason === 'rate-overlimit'
        ? 'WhatsApp says too many link attempts. Wait 10 to 15 minutes before trying again.'
        : 'WhatsApp turned down the pairing request.';
      if (willRetry) {
        out(`${hint} (${reason}) Trying again with a fresh session (${attempt + 1} of 3)...`);
        return;
      }
      out(`${hint} (${reason})`);
      out('Could not get a pairing code after 3 tries. Check the number has the country code and no leading zero,');
      out('or run `login` without --code to scan a QR code instead.');
      store.close();
      process.exit(1);
    },
    onQr: async (qr) => {
      try {
        const QR = await import('qrcode-terminal');
        (QR.default ?? QR).generate(qr, { small: true }, (s: string) => out(s));
      } catch {
        out('Could not draw the QR here. Try `login --code` to link with a pairing code instead.');
        out(qr);
      }
      out('Scan this with your phone: WhatsApp > Settings > Linked devices > Link a device.');
      out('If it\'s cut off, make this window bigger. A new QR appears every 20 seconds or so.');
    },
    onCloseBeforeOpen: (code) => {
      if (codeShown && !linked && code !== 515) qrHint();
    },
    onOpen: () => {
      linked = true;
      out('Linked! Syncing your recent chats, this can take up to a minute...');
      // Wait for the first history batches, then stop once things go quiet.
      finishTimer = setTimeout(finish, 45_000);
    },
    onHistory: (n) => {
      if (n > 0) {
        historyCount += n;
        out(`  synced ${historyCount} messages`);
      }
      if (finishTimer) clearTimeout(finishTimer);
      finishTimer = setTimeout(finish, 15_000);
    },
  });

  process.on('SIGINT', () => void finish());
}
