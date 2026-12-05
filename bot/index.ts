/**
 * Standalone bot runner (long-polling mode).
 *
 * Use this ONLY if you run the bot as a separate process from the server.
 * The server itself (server/src/index.ts) already starts the bot in
 * polling mode by default — do NOT run both at once (Telegram delivers
 * each update to one receiver only, and polling + webhook conflict).
 *
 *   cd bot && npm install && TELEGRAM_BOT_TOKEN=... npm start
 *
 * Env: TELEGRAM_BOT_TOKEN (required), WEBAPP_URL, CRON_SECRET.
 * The worker pass (due draws, poll closes, reminders) runs here too,
 * every 60 seconds, using the same runDueJobs() as the server.
 */
import { loadConfig } from '../server/src/config.js';
import { createBot, telegramApiFromBot } from '../server/src/bot.js';
import { createStore } from '../server/src/store.js';
import { runDueJobs } from '../server/src/worker.js';

const config = loadConfig();
if (!config.botToken) {
  console.error('TELEGRAM_BOT_TOKEN is not set. Copy .env.example to server/.env and fill it in.');
  process.exit(1);
}

const store = createStore();
const bot = createBot(config.botToken, store, config.webAppUrl);

await bot.start();
console.log('[admin-tools-bot] polling started');

// Worker pass: same due-job runner as the server's in-process worker and
// the /api/cron/run endpoint. Idempotent — re-running a done job is a no-op.
const api = telegramApiFromBot(bot);
setInterval(() => {
  void (async () => {
    const stats = await runDueJobs(store, api, { webAppUrl: config.webAppUrl });
    if (stats.processed > 0) {
      console.log('[admin-tools-bot] worker pass:', JSON.stringify(stats));
    }
  })();
}, 60 * 1000);

process.on('SIGINT', () => {
  store.close();
  process.exit(0);
});
process.on('SIGTERM', () => {
  store.close();
  process.exit(0);
});
