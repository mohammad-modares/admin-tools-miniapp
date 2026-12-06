# Admin Tools — Telegram Mini App

A Telegram Mini App + bot for channel/group admins: **transparent
giveaways**, **polls & quizzes**, and **event RSVPs** — in 8 languages
(fa / en / ar / tr / es / ru / zh / hi), monetized with Telegram Stars. One subscription
per group, 150 Stars/month, 7-day free trial.

> **MVP status (5 Dec 2026):** built and verified locally. Server 83
> tests + client 40 tests pass; both build/typecheck/lint clean. The bot
> is **@grouptoolkitbot** (created 6 Dec 2026); the token lives in
> `server/.env` only (never committed). **In-Telegram runtime and any
> real Stars payment are unverified** — they need the live bot + deployed
> URLs (see [DEPLOY.md](DEPLOY.md)).

## What it does

| Tool | What the admin gets |
|---|---|
| **Giveaway** | Membership check (group + up to 3 channels), SHA-256 seed commitment published *before* the draw, Fisher–Yates draw on a frozen list, seed revealed after so anyone can verify; winner stored, 48 h claim window, first reserve replaces an unclaimed win. Public result page with a stable link. |
| **Poll / Quiz** | Single-choice, multiple-choice, or quiz with a correct answer; speed scoring (100 pts + up to 50 speed bonus); leaderboard after close; correct answer revealed only after close; CSV export (Pro). |
| **Event RSVP** | Coming / Maybe / Not coming with live counters, capacity cap, waitlist with auto-promotion, reminders 24 h and 1 h before. |

Free plan per group: 1 active giveaway (≤100 participants), 2 active
polls, 1 active event (≤100 "coming"). Pro (150 Stars/month/group):
unlimited tools, up to 10,000 giveaway participants, cumulative quiz
leaderboard, CSV export, no branding on public result pages.

**Privacy by design:** the bot runs with Privacy Mode ON — it never
receives ordinary group message text and stores none. Membership is
checked on demand via `getChatMember`. Public result pages show display
names only, never numeric user ids.

**i18n:** every string comes from `src/shared/i18n/*` (fa/en/ar/tr/es);
a CI test fails if any key is missing in any language. RTL for fa/ar;
Persian deadlines show Jalali alongside Gregorian.
Non-English strings are first drafts — money and draw-transparency
texts need a native-speaker review before launch (spec §9).

## Project structure

```
admin-tools-miniapp/
├── src/shared/            # Code shared by client and server (no Node/DOM deps)
│   ├── languages.ts       # 8-language registry (fa/en/ar/tr/es/ru/zh/hi)
│   ├── types.ts           # Domain + API DTOs
│   ├── pricing.ts         # Stars pricing — single source of truth (Pro 150)
│   ├── scoring.ts         # Quiz speed scoring
│   └── i18n/              # fa/en/ar/tr/es/ru/zh/hi + t() + key-completeness helpers
├── client/                # React 19 + TypeScript + Vite Telegram Mini App
│   └── src/               # App, dashboard, 3 tools, subscription, public results
├── server/                # Node + TypeScript + Express 5 + grammY
│   └── src/               # config, auth (initData HMAC), store (SQLite),
│                          # services (giveaway/poll/event/subscription),
│                          # bot, worker (scheduled jobs), payments (Stars XTR)
├── bot/                   # Standalone bot runner (grammY, polling)
├── CONTRACT.md            # API & integration contract (read before changing APIs)
└── DEPLOY.md              # Getting it live: Render + Netlify + cron-job.org
```

Scheduled work (draws, poll closes, reminders) is a `jobs` table + a
worker pass that runs every 60 s in-process **and** via
`POST /api/cron/run` (external free cron, e.g. cron-job.org) — Render
free sleeps, so the service must never be assumed always-on.

## Development

Prerequisites: Node ≥ 24.

```bash
# Server (port 3000)
cd server
cp ../.env.example .env   # fill in TELEGRAM_BOT_TOKEN when you have it
npm run dev               # tsx watch

# Client (port 5173, proxies /api and /r → localhost:3000)
cd client
npm run dev
```

Verification (all must pass, and do):

```bash
npm test --workspaces && npm run typecheck --workspaces \
  && npm run lint --workspaces && npm run build --workspaces
# server: 83 tests · client: 40 tests
```

## Getting it live

> Full click-by-click runbook: [DEPLOY.md](DEPLOY.md) — Render free
> tier for the API server, Netlify for the client, cron-job.org to wake
> the server every 5 minutes. BotFather: Menu Button → Netlify URL;
> `/newapp` for the Mini App link; Privacy Mode stays ON.

User-side steps, in order:

1. **Bot token** — in `server/.env` as `TELEGRAM_BOT_TOKEN`
   (@grouptoolkitbot already exists; never commit the token).
2. **Deploy the server** — Render Blueprint from `render.yaml`; set
   `TELEGRAM_BOT_TOKEN` + `CRON_SECRET` in the dashboard.
3. **Deploy the client** — Netlify, base directory `client`,
   `VITE_API_URL` = the Render URL; then set `WEBAPP_URL` +
   `CORS_ORIGINS` on Render to the Netlify URL.
4. **Wake-up cron** — cron-job.org POSTs `/api/cron/run` with
   `x-cron-secret` every 5 minutes.
5. **Test with 10–20 real groups** (fa + en first), then native-speaker
   review of the money/transparency strings in all 8 languages.

## Notes and open questions

- **In-Telegram runtime is unverified** — WebApp init, `openInvoice`,
  and bot callbacks were never exercised inside real Telegram (needs a
  live bot + URL). The client degrades gracefully outside Telegram
  (preview banner, purchases blocked with a notice).
- **Stars flow is implemented but never exercised with a real payment.**
- Phase 2 (not in this MVP): group stats without reading message text,
  bulk join-request approval, weighted draws, multi-group admin bundle.
- Price: the build defaults to 150 Stars/month per group. The final
  price inside the 150–200 range is set by A/B testing in closed beta —
  change `PRO_PRICE_STARS` in `src/shared/pricing.ts` only.

## License

MIT — see `LICENSE`.
