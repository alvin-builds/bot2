const http = require('http');
const makeWASocket = require('@whiskeysockets/baileys').default;
const {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');

// ---------- CONFIG ----------
const KEEP_ONLINE_MS = 10 * 1000;
const AUTO_VIEW_STATUS = true;
const AUTO_READ_MESSAGES = false;
const AUTH_DIR = './auth_info';
const PHONE_NUMBER = '254708795319'; // your number, no +

const FRIENDLY_EMOJIS = ['🎅', '💎', '❤️', '🔥', '✨'];
// ----------------------------

const PORT = process.env.PORT || 10000;
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Bot is alive');
}).listen(PORT, '0.0.0.0', () => {
  console.log('HTTP server listening on port', PORT);
});

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  console.log('Using Baileys version:', version);

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    // Important: don't ignore status broadcasts
    shouldIgnoreJid: () => false
  });

  sock.ev.on('creds.update', saveCreds);

  // Pairing code only
  if (!sock.authState.creds.registered) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        console.log('PAIRING CODE:', code);
      } catch (e) {
        console.error('Pairing error:', e.message);
      }
    }, 3000);
  }

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
      console.log('Connection closed. Reconnecting:', shouldReconnect);
      if (shouldReconnect) startBot();
      else console.log('Logged out — delete auth_info and re-pair.');
    } else if (connection === 'open') {
      console.log('✅ Connected to WhatsApp');
      keepOnline(sock);
    }
  });

  // Status handler — improved
  if (AUTO_VIEW_STATUS) {
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      for (const msg of messages) {
        try {
          // Detect status broadcast (personal status)
          const isStatus =
            msg.key.remoteJid === 'status@broadcast' ||
            msg.key.remoteJid?.endsWith('@broadcast');

          if (!isStatus) continue;

          const participant = msg.key.participant || msg.key.remoteJid;
          console.log('Status received from:', participant);

          // 1. Mark as read (view)
          try {
            await sock.readMessages([msg.key]);
            console.log('✅ Viewed status from', participant);
          } catch (e) {
            console.error('Read error:', e.message);
          }

          // 2. Wait a moment, then react
          await new Promise((r) => setTimeout(r, 1500));

          const emoji = FRIENDLY_EMOJIS[Math.floor(Math.random() * FRIENDLY_EMOJIS.length)];

          // 3. Send reaction — try with statusJidList first (v6 compatibility)
          try {
            await sock.sendMessage(
              'status@broadcast',
              { react: { text: emoji, key: msg.key } },
              { statusJidList: [participant] }
            );
            console.log('✅ Reacted to status:', emoji, 'from', participant);
          } catch (e1) {
            console.error('React attempt 1 failed:', e1.message);
            // Fallback: without statusJidList (v7+)
            try {
              await sock.sendMessage('status@broadcast', {
                react: { text: emoji, key: msg.key }
              });
              console.log('✅ Reacted (fallback):', emoji, 'from', participant);
            } catch (e2) {
              console.error('React attempt 2 failed:', e2.message);
            }
          }
        } catch (e) {
          console.error('Status handler error:', e.message);
        }
      }
    });
  }

  // Also listen for status messages via 'messages.update' (some versions)
  sock.ev.on('messages.update', async (updates) => {
    for (const update of updates) {
      if (update.key?.remoteJid === 'status@broadcast' && update.update?.message) {
        console.log('Status update detected:', update.key.participant);
      }
    }
  });

  return sock;
}

function keepOnline(sock) {
  setInterval(async () => {
    try {
      await sock.sendPresenceUpdate('available');
    } catch (e) {
      console.error('Presence update failed:', e.message);
    }
  }, KEEP_ONLINE_MS);
}

startBot().catch((e) => console.error('Fatal:', e));
