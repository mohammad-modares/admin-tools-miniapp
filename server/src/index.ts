import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createBot, telegramApiFromBot } from './bot.js';
import { createStore } from './store.js';
import { runDueJobs } from './worker.js';

const config = loadConfig();
const store = createStore();

const app = createApp(config, store);

app.listen(config.port, () => {
  console.log(`[admin-tools] server listening on http://localhost:${config.port}`);
  console.log(
    `[admin-tools] bot token: ${config.botToken ? 'configured' : 'NOT SET (Stars + bot disabled)'}`,
  );
  console.log(`[admin-tools] dev auth bypass: ${config.devBypassAuth ? 'ON (local testing only!)' : 'off'}`);
  console.log(
    `[admin-tools] cron endpoint: ${config.cronSecret ? 'enabled' : 'disabled (no CRON_SECRET)'}`,
  );
});

// Bot in long-polling mode (default). If you set a Telegram webhook instead,
// set RUN_BOT=false — polling and webhook cannot run at the same time.
// One bot instance serves polling, the webhook route (via app.ts) and the
// worker's Telegram API adapter.
const bot = config.botToken ? createBot(config.botToken, store, config.webAppUrl) : null;
if (bot && config.runBot) {
  bot.start().catch((err) => {
    console.error('[admin-tools] bot failed to start (is a webhook set? set RUN_BOT=false):', err);
  });
  console.log('[admin-tools] bot polling started');
}

// Worker: run due jobs every 60 s while the service is awake. The external
// cron (POST /api/cron/run) wakes the service and runs the same pass.
if (bot) {
  const api = telegramApiFromBot(bot);
  setInterval(() => {
    void runDueJobs(store, api, { webAppUrl: config.webAppUrl }).catch((err) => {
      console.error('[admin-tools] worker pass failed:', err);
    });
  }, 60 * 1000);
}

process.on('SIGINT', () => {
  store.close();
  process.exit(0);
});
process.on('SIGTERM', () => {
  store.close();
  process.exit(0);
});
