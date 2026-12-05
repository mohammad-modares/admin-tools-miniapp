/**
 * Server configuration, read from environment variables only.
 * Never commit a real token — see ../../.env.example.
 */
export interface Config {
  port: number;
  /** Telegram bot token. Empty = Stars + bot features disabled. */
  botToken: string;
  /** Public URL of this server (used for the webhook + Mini App links). */
  publicUrl: string;
  /** Browser origins allowed to call the API (the Mini App host). Empty = any origin. */
  corsOrigins: string[];
  /** Telegram user IDs allowed to call admin endpoints (comma-separated). */
  adminUserIds: number[];
  /**
   * LOCAL TESTING ONLY. When true, requests without a valid initData are
   * treated as a fixed dev user (id 1). NEVER enable in production.
   */
  devBypassAuth: boolean;
  /** Optional secret Telegram sends with webhook updates (set the same in BotFather). */
  webhookSecret: string;
  /** Run the bot in long-polling mode inside the server process. */
  runBot: boolean;
  /** Mini App URL shown by the /start button. Defaults to publicUrl. */
  webAppUrl: string;
  /**
   * Secret the external cron sends with POST /api/cron/run
   * (header x-cron-secret). Empty = the cron endpoint is disabled (404).
   */
  cronSecret: string;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // On Render the platform sets RENDER_EXTERNAL_URL to the service's public
  // URL, so PUBLIC_URL never has to be typed in by hand after first deploy.
  const publicUrl = (
    env.PUBLIC_URL ??
    env.RENDER_EXTERNAL_URL ??
    'http://localhost:3000'
  ).replace(/\/$/, '');
  return {
    port: envInt('PORT', 3000),
    botToken: env.TELEGRAM_BOT_TOKEN ?? '',
    publicUrl,
    corsOrigins: (env.CORS_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    adminUserIds: (env.ADMIN_USER_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number)
      .filter(Number.isFinite),
    devBypassAuth: env.DEV_BYPASS_AUTH === 'true',
    webhookSecret: env.WEBHOOK_SECRET ?? '',
    runBot: env.RUN_BOT !== 'false',
    webAppUrl: env.WEBAPP_URL ?? publicUrl,
    cronSecret: env.CRON_SECRET ?? '',
  };
}
