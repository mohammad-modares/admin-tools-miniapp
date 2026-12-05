# Admin Tools — getting it live

> Full click-by-click runbook. The summary below is the shape of it; the
> steps here are the ones that need a human (a bot token, dashboard clicks).
> Nothing here spends money: Render free tier, Netlify free tier,
> cron-job.org free tier.

## 0. What already exists

- **Bot: @groupadmintools_bot** ("Admin Tools") — created 5 Dec 2026 via
  @BotFather. The token is written into `server/.env` by hand (never
  committed, never shared). If you are reading this before the token is
  in place, that is the only missing piece for step 1.
- The code in this repo: Mini App client (`client/`), API + bot server
  (`server/`), standalone bot runner (`bot/`).

## 1. Server env

```bash
cp .env.example server/.env
# Edit server/.env:
#   TELEGRAM_BOT_TOKEN=<the token from BotFather for @groupadmintools_bot>
#   CRON_SECRET=<a random hex string, see below>
# Leave PUBLIC_URL / WEBAPP_URL / CORS_ORIGINS unset for now.
```

Generate the cron secret (any random hex works):

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

## 2. Deploy the server (Render, free tier)

1. Push this repo to GitHub (public or private — your call).
2. Render dashboard → New → Blueprint → point at the repo. Render reads
   `render.yaml` and creates the `admin-tools-server` web service
   (Frankfurt, free plan, Node 24).
3. At creation Render prompts for the `sync: false` vars — paste
   `TELEGRAM_BOT_TOKEN` (from `server/.env`) and `CRON_SECRET` (same
   value as in `server/.env`). Leave `WEBAPP_URL` / `CORS_ORIGINS` blank
   for now; set them after step 3.
4. Wait for the deploy. Check `https://<service>.onrender.com/health`
   returns `{"ok":true}`.

## 3. Deploy the client (Netlify, free tier)

1. Netlify dashboard → Add new site → Import an existing project →
   point at the same repo, **Base directory `client`**.
2. Before the first production deploy, set the environment variable
   `VITE_API_URL` to the Render service URL from step 2
   (e.g. `https://admin-tools-server.onrender.com`). It is baked into
   the client build at build time.
3. Deploy. Note the site URL, e.g.
   `https://admin-tools-miniapp.netlify.app`.
4. Back in the Render dashboard, set `WEBAPP_URL` and `CORS_ORIGINS` to
   that Netlify URL and redeploy the service.

## 4. Wake-up cron (cron-job.org, free)

Render free sleeps after ~15 min idle. Scheduled draws, poll closes and
event reminders only run while the service is awake, so an external cron
wakes it:

1. Create a free account at cron-job.org.
2. Create a job: URL `https://<service>.onrender.com/api/cron/run`,
   method `POST`, header `x-cron-secret: <CRON_SECRET>`, every 5 minutes.
3. The endpoint runs one worker pass (due draws, closes, reminders) and
   returns immediately. No secret → the endpoint is disabled (404).

## 5. BotFather: Mini App + menu button

In Telegram, talk to **@BotFather**:

1. `/mybots` → `@groupadmintools_bot` → Bot Settings → Menu Button →
   set the URL to the Netlify URL from step 3, title "Admin Tools".
2. `/newapp` → select `@groupadmintools_bot` → title "Admin Tools",
   short name `admintools`, description (short, English) → upload a
   640×360 image → the app link becomes
   `t.me/groupadmintools_bot/admintools`. Set it as the Main Mini App
   if you want the "Open App" button on the bot profile.
3. `/mybots` → `@groupadmintools_bot` → Bot Settings → **Privacy Mode**:
   leave it ON (the default for new bots). The app is built for it — the
   bot never reads ordinary group message text, and the product page
   says so.
4. Payments: no toggle is needed for Stars — the server sends invoices
   in XTR with an empty provider_token, which Telegram accepts for any
   bot. (Same as Kalameh.)

## 6. Smoke test (in Telegram, with a test group)

1. Create a test group, add `@groupadmintools_bot` as an admin (it needs:
   send messages, edit its own messages, delete its own messages; pin is
   optional).
2. The bot posts a welcome message — tap "Open dashboard". The dashboard
   opens in the group's language, shows Free plan and the three tool cards.
3. Create a giveaway (1 winner, deadline 10 minutes from now), publish it,
   enter from a second account, wait for the draw. Check the public result
   page: commitment hash was published before the draw, seed revealed
   after, winners match a manual re-run.
4. Create a quiz (2 options, one correct), vote from two accounts, wait
   for close — the correct answer appears only after close, with a
   leaderboard.
5. Create an event (capacity 1), RSVP "Coming" from two accounts — the
   second lands on the waitlist; cancel the first → the second is
   promoted and gets a private message (only if they started the bot).
6. Upgrade the group to Pro (7-day trial first, then a real Stars
   purchase) and confirm the plan flips to Pro in the dashboard.

## 7. After launch

- Directory listings (free): TG.app, MiniApps Store, Tongram, Storebot,
  Telegram Apps Center (via @AppCenterBot). Each wants the Mini App link,
  a short English description and screenshots.
- Closed beta: 10–20 real groups (fa + en first), fix bugs, then have a
  native speaker review the money/transparency strings in all 5 languages
  (spec §9) before the wider launch.
- Price: the build defaults to 150 Stars/month per group. The final price
  inside the 150–200 range is set by A/B testing in closed beta — change
  `PRO_PRICE_STARS` in `src/shared/pricing.ts` only.
