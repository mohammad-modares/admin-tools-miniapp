# Admin Tools Mini App — API & integration contract

Read first: the spec PDF
`~/workspace/your_files/mvp-spec-telegram-admin-tools/mvp-spec-telegram-admin-tools.pdf`
(§6 giveaway, §7 poll/quiz, §8 RSVP, §9 i18n, §10 bot/privacy, §12 data model,
§13 architecture, §14 payments, §15 edge cases).

Reference patterns (copy, do not modify): `~/workspace/projects/kalameh-miniapp`
— `server/src/auth.ts` (initData HMAC), `server/src/payments.ts` (Stars XTR
invoices), `server/src/store.ts` (node:sqlite + JSON fallback, `Store`
interface), `server/src/app.ts` (Express + CORS + auth middleware),
`server/src/config.ts`, `client/src/api.ts` (fetch wrapper + timeout),
`client/src/i18n.ts`, `src/shared/languages.ts`.

Shared code already written in this repo (import it, do not duplicate):
`src/shared/languages.ts`, `src/shared/types.ts`, `src/shared/pricing.ts`
(`PRO_PRICE_STARS = 150`, `PLAN_CAPS`, `TRIAL_DAYS = 7`),
`src/shared/scoring.ts` (`quizPoints`), `src/shared/i18n/*` (fa/en/ar/tr/es
+ `t()` + `missingKeys`/`extraKeys`).
Draw fairness already written: `server/src/draw.ts` (`generateSeed`,
`seedCommitment`, `participantListHash`, `drawWinners`, `verifyDraw`).

## Conventions

- TypeScript strict, ESM, `.js` extensions on relative imports
  (moduleResolution `nodenext`), exactly like Kalameh.
- All server routes live in `server/src/app.ts` (`createApp(config, store)`),
  all bot logic in `server/src/bot.ts` (`createBot(token, store, webAppUrl)`).
  New tools (Dec 2026) register via route modules in `server/src/routes/`
  (`registerXRoutes(app, ctx)` — one import + one call in the marked mount
  block in `createApp`); shared plumbing is `RouteContext`
  (`server/src/routeContext.ts`).
- All storage goes through the `Store` interface in `server/src/store.ts`
  (SQLite primary, JSON fallback) — never raw SQL outside the store.
- Errors: JSON `{ "error": "<code>" }`, code from the `errors.*` i18n keys
  (`not_admin`, `not_member`, `already_entered`, `giveaway_closed`,
  `poll_closed`, `event_full`, `payment_failed`, `not_found`,
  `invalid_input`, `rate_limited`, `generic`). HTTP 400 validation,
  401 no/invalid initData, 403 not admin / not member, 404 unknown id,
  409 conflict (already entered, already voted is NOT an error — votes can
  change until close), 429 rate limited.
- Every mutating endpoint requires the `x-telegram-init-data` header
  (Kalameh `validateInitData`). `DEV_BYPASS_AUTH=true` accepts a fixed dev
  user (id 1) — local testing only, never in production.
- All timestamps are ISO-8601 UTC strings. All ids are Telegram numeric ids,
  except public result tokens (random hex, in the URL).
- Public result pages NEVER include numeric user ids — display names only.
- Money + draw operations are idempotent: re-delivering a webhook or
  re-running a job must never double-activate or double-draw.
- **Resolved response shapes (integration decisions, Dec 2026):**
  mutation endpoints return the updated detail DTO, never a bare
  `{ ok: true }` — `enter` / `withdraw` / `claim` / `cancel` /
  `run-early` → `GiveawayDetail`; `vote` → `PollDetail`; `rsvp` →
  `EventDetail` + `waitlisted?` + `waitlistPosition?`; `cancel` (event)
  → the updated `EventRow`; `delete` (group) → `{ ok: true }`.
  `GET /api/me/data` → `{ counts: { giveawayEntries, pollVotes,
  eventRsvps, payments } }`. `GET /r/:token` (poll) →
  `results: [{ option, votes, pct }]`, plus `totalVotes`,
  `correctOption` / `explanation` / `leaderboard` (names only, no user
  ids) once closed. `SubscriptionResponse` carries `lastChargeId`
  (latest confirmed payment, null when none) so the refund form can
  prefill it.

## Auth & groups

- `GET /api/dashboard?groupId=<chatId>` → `DashboardResponse`. The caller
  must be an admin of that group (verified live via `getChatMember`, cached
  10 min in memory). 403 otherwise.
- `GET /api/me/groups` → `MyGroupsResponse` (`{ groups: [{ id, title,
  plan, defaultLanguage }] }`, no user ids). Only groups where the bot is
  still a member (stored `active` status, kept by `my_chat_member`) AND
  the caller is an admin/creator right now (verified live via
  `getChatMember`). Powers the group picker when the Mini App opens
  without a groupId.
- `POST /api/group/:id/language { "language": "fa"|"en"|"ar"|"tr"|"es" }`
  (admin) — set the group's default language (used for bot messages in the
  group). Returns the group row.
- `POST /api/me/language { "language": ... }` — set the caller's own
  language (Mini App UI), independent of the group language.
- `GET /api/group/:id/subscription` → `SubscriptionResponse`.
- `POST /api/group/:id/trial` (admin) — start the one-time 7-day trial.
  409 if the group already had a trial. Returns `SubscriptionResponse`.
- `POST /api/group/:id/subscribe` (admin) — create a Stars invoice
  (XTR, `PRO_PRICE_STARS`, empty provider_token, payload
  `sub:<groupId>:<uuid>`). Returns `{ "invoiceLink": string }`. The payment
  record is created with status `issued`; activation happens only in the
  bot's `successful_payment` handler, keyed by `telegram_payment_charge_id`
  (duplicate charge ids are ignored).
- `POST /api/group/:id/refund { "chargeId": string }` (admin) — calls
  `refundStarPayment` with that charge id, marks the payment `refunded`,
  cancels the group's Pro immediately. Returns `SubscriptionResponse`.

## Giveaways

- `POST /api/group/:id/giveaways` (admin) — body `CreateGiveawayRequest`.
  Validation: title 1–128 chars; description ≤ 512; winnerCount 1–20;
  reserveCount 0–5; deadlineAt 10 min–30 days in the future;
  requiredChannels ≤ 3 usernames (letters/digits/underscore, no @);
  `minMembershipDays` / `excludeRecentWinners` are Pro-only (400 on free).
  Plan caps: free = 1 active giveaway per group, 100 participants max.
  On create the server generates the seed (`generateSeed`), stores
  `seedCommitment`, creates a `giveaway_draw` job at the deadline, and posts
  the tool message in the group (bot). Returns the `GiveawayRow` plus
  `published: boolean` — false when the group message could not be
  posted (the row is still saved; the Mini App warns the admin).
- `GET /api/giveaways/:id` → `GiveawayDetail` (any group member; entries
  list display names only; the seed is NOT returned until after the draw).
- `POST /api/giveaways/:id/enter` — one entry per user. Checks, in order:
  giveaway is `active`; user is a group member (`getChatMember`); user is
  not a bot; member of every required channel; seniority (Pro, via
  `getChatMember` join date when Telegram provides it — if Telegram does not
  provide a join date, treat as eligible); free-plan participant cap not
  exceeded. 409 `already_entered` on a second enter.
- `POST /api/giveaways/:id/withdraw` — allowed until the list freezes.
- `POST /api/giveaways/:id/claim` — the winner confirms the prize (sets
  `claimedAt`). Only a winner, only while `drawn` and inside 48 h.
- `POST /api/giveaways/:id/cancel { "reason": string }` (admin) — only
  before freeze. Reason is shown on the public page.
- `POST /api/giveaways/:id/run-early` (admin) — run the draw now (same
  procedure as the scheduled draw).
- Draw procedure (worker, `giveaway_draw` job, and `run-early`): freeze the
  list (status `frozen`); re-check every valid entry's membership
  (`getChatMember` group + channels, up to 3 retries with delay; on
  persistent Telegram failure delay the job 5 min and notify the admin —
  NEVER draw with incomplete data); mark leavers/bots `ineligible` with a
  reason; compute `participantListHash`; `drawWinners(sortedIds, seed, …)`;
  store winners/reserves, `drawnAt`, `listHash`, status `drawn`; publish
  the public result page data; edit the group message with the winners;
  notify winners in private (best effort — skip silently when the user
  never started the bot). After 48 h without a claim, the worker promotes
  the first reserve (record the reason on the result page).
- `GET /r/:token` — public result payload. The token identifies the tool
  (giveaway / poll / event). Response: `{ "kind": ..., "title": ...,
  "status": ..., "commitmentHash"?, "listHash"?, "revealedSeed"?,
  "winners": [{ "firstName": string }] | "results": ..., "attendees": ...,
  "branding": boolean }` — display names only, no numeric ids. This
  endpoint needs NO auth. The client renders it at route `/r/:token`.

## Polls & quizzes

- `POST /api/group/:id/polls` (admin) — body `CreatePollRequest`.
  Validation: question 1–300 chars; options 2–10, each 1–100 chars;
  `maxChoices` 1–10 (1 for single/quiz); quiz requires `correctOption`
  0 ≤ correct < options.length; deadlineAt ≤ 30 days ahead. Plan caps:
  free = 2 active polls per group. Creates a `poll_close` job at the
  deadline and posts the tool message. Returns the `PollRow` plus
  `published: boolean` (false when the group message could not be posted).
- `GET /api/polls/:id` → `PollDetail`. Live percentages on the group
  message; raw counts only to admins. For a quiz, `correctOption` is
  NEVER returned before close.
- `POST /api/polls/:id/vote { "choices": number[], "answerMs": number }` —
  one vote per user, changeable until close (re-vote replaces). `answerMs`
  is measured by the client from quiz render to submit, clamped
  server-side to 0–30 000 ms; it feeds `quizPoints` at close. Anonymous
  polls: the server stores the vote (needed for counts) but the API never
  returns voter identities, not even to admins.
- `GET /api/polls/:id/csv` (admin, Pro only) — CSV of anonymised results
  (`text/csv` download). Free plan → 403.
- Close procedure (worker, `poll_close` job): set `closed`; compute the
  quiz leaderboard with `quizPoints` (only after close); edit the group
  message with final percentages + correct answer (quiz).

## Events / RSVP

- `POST /api/group/:id/events` (admin) — body `CreateEventRequest`.
  Validation: title 1–128 chars; description ≤ 512; `startsAt` in the
  future; capacity ≥ 0. Plan caps: free = 1 active event, 100 `coming`
  max. Creates two `event_reminder` jobs (24 h and 1 h before start) and
  posts the tool message. Returns the `EventRow` plus `published: boolean`
  (false when the group message could not be posted).
- `GET /api/events/:id` → `EventDetail` (counts + my RSVP + attendee
  list with display names).
- `POST /api/events/:id/rsvp { "status": "coming"|"maybe"|"not_coming" }`
  — changeable until the event starts. Capacity: when `coming` is at cap,
  a new `coming` goes to `waitlist` with the next queue position and the
  response says so (`eventFull` path). Cancelling a `coming` (→
  `not_coming` or withdraw) auto-promotes the first waitlisted user
  (lowest position) to `coming` and sends them a private message
  (best effort). At event start, re-check membership of attendees the
  same way as the draw (leavers are dropped from the list).
- `POST /api/events/:id/cancel` (admin) — announces in the group and in
  private to `coming`/`maybe` (best effort).
- `GET /api/events/:id/csv` (admin, Pro only) — CSV of the attendee list.
- Reminder procedure (worker, `event_reminder` job): one private message
  per user per reminder, only to `coming`/`maybe`; skip users who never
  started the bot (Telegram 403 → mark skipped, never retry-loop).

## Cron / worker (Render free sleeps — design for it)

- `POST /api/cron/run` — header `x-cron-secret: <CRON_SECRET>` (env;
  missing secret → the endpoint is disabled, 404). Runs one worker pass
  immediately (due jobs: draws, poll closes, reminders, expiry reminders).
  This is what the external free cron (cron-job.org, every 5 min) calls to
  wake the service. The in-process worker ALSO runs the same pass every
  60 s while the service is awake. Both paths call the same `runDueJobs()`.
- `subscription_expiry` jobs: created at subscription start for
  (expiry − 3 days); the job sends the admin a reminder. Expiry itself is
  derived from dates (no job needed): after expiry, active tools run to
  their natural end, new Pro tool creation is locked, no data is deleted.
- Job claiming must be atomic-ish for a single process: pick due jobs,
  mark `failed` after 3 attempts, record `lastError`. Re-running a `done`
  job is a no-op (idempotency keys: giveaway id for draws, poll id for
  closes, event id + reminder kind for reminders).

## Bot (grammY, `server/src/bot.ts`)

- Commands (private chat): `/start` → welcome + dashboard button (a
  plain `url` button to the t.me Mini App link); `/help`; `/mydata` →
  summary of the user's stored records; `/mydata delete` → delete the
  user's records. `/start` in a group carries that group's id in a
  `?startapp=group_<id>` deep link, so the dashboard opens for the
  right group. NOTE: `web_app` buttons are never used — Telegram rejects
  them in group messages (`BUTTON_TYPE_INVALID`). All links are `url`
  buttons to `https://t.me/<botusername>/admintools?startapp=...`
  (bot username resolved via `getMe()`; the link row is omitted when
  it cannot be resolved).
- Group events: `my_chat_member` (bot added) → create/refresh the group
  row, send the welcome message in the guessed group language with a
  dashboard button (t.me deep link `?startapp=group_<id>`); bot promoted
  member → administrator → re-send the same welcome (adding directly as
  admin sends it once, never twice); bot removed
  → mark group `bot_removed`, stop its jobs, schedule data deletion after
  30 days (a `subscription_expiry`-style cleanup job; admin can also
  delete immediately from the dashboard — add `POST /api/group/:id/delete`
  (admin) for that).
- Tool messages: every published tool gets one bot message in the group
  with an inline keyboard (Enter / Vote / Coming… + a 🔗 `url` button to
  the t.me deep link `?startapp=<kind>_<id>`). Callback queries run
  the same service functions as the API and then edit the message text
  (live percentages / counters). Message edits are throttled: at most one
  edit per tool message per 30 s (coalesce in memory).
- Payments: `pre_checkout_query` → answer OK within 10 s (validate the
  payload format only). `successful_payment` → look up the issued payment
  by `invoice_payload`, ignore duplicate `telegram_payment_charge_id`,
  activate the group's Pro for 30 days from now (or extend), mark the
  payment `confirmed`, send a receipt to the payer.
- Privacy Mode ON: the bot never reads ordinary group message text — no
  `bot.on('message')` handler for group text, no message-text storage.
  Only commands addressed to it, replies to its own messages, membership
  events, callbacks and payments.
  - **Exception (Dec 2026, anti-spam + analytics):** ONE `bot.on('message')`
    handler, scoped to groups where anti-spam or analytics is enabled
    (a bot that is a group admin receives all group messages regardless
    of Privacy Mode ON). It processes text IN MEMORY ONLY for
    moderation/FAQ matching and NEVER stores message text. The only thing
    persisted is aggregate counts (`message_stats`: per-user per-day
    counts, also used by analytics). Flood control uses an in-memory
    sliding window, not the DB.
- Rate limiting: all `api.sendMessage` / `editMessageText` calls go
  through one central queue in `bot.ts` that respects Bot API limits
  (max ~30 msg/s globally; back off on 429 with `retry_after`).
- When `TELEGRAM_BOT_TOKEN` is empty, the server still starts; bot
  features and Stars are disabled (same as Kalameh).
- Webhook endpoint: `POST /telegram/webhook` (secret-token check against
  `WEBHOOK_SECRET` when set). Default run mode is polling (`RUN_BOT=true`,
  as in Kalameh); set `RUN_BOT=false` when a webhook is configured.

## Store interface (`server/src/store.ts`)

Tables (spec §12): `groups`, `users`, `giveaways`, `giveaway_entries`,
`polls`, `poll_votes`, `events`, `event_rsvps`, `payments`, `jobs`.
Plus `group_admins` is NOT a table — admin status is checked live via
`getChatMember` with a 10-min in-memory cache (spec §3). The `Store`
interface exposes typed methods for every entity (upsert/get/list/update
per table) plus: `claimDueJobs(nowIso, limit)`, `markJobDone/Failed`,
`getGroupTools(groupId)` (dashboard summaries), `getActiveToolsCount`,
`getCumulativeQuizScores(groupId)` (Pro leaderboard), `deleteGroupData`,
`deleteUserData`. SQLite via `node:sqlite` with the JSON fallback, same
as Kalameh's store. Data dir `<repo>/server/data` (gitignored).

## Client (React 19 + Vite + @twa-dev/sdk)

- Routes (no router lib — tiny hash router like Kalameh's App state):
  dashboard (`?groupId=`), tool detail (`?tool=giveaway:<id>` /
  `poll:<id>` / `event:<id>`), create forms, subscription view,
  public result (`/r/:token` — same client build, no auth header).
- `src/shared/i18n` drives ALL strings; `dir` is set from the language
  (rtl for fa/ar); dates/numbers via `Intl` with the language's BCP-47
  tag (fa: Persian digits + Jalali calendar alongside Gregorian for
  deadlines — `Intl.DateTimeFormat('fa-IR', { calendar: 'persian' })`).
- Telegram theme: use `WebApp.themeParams` + MainButton where it fits;
  44 px minimum touch targets; respect light/dark theme.
- API client mirrors Kalameh's `client/src/api.ts` (initData header,
  timeout, `ApiError` with `code`).
- Forms validate the same limits as the server (title lengths, option
  counts, deadlines) and show server error codes via i18n.
- Public result page: fetch `GET /r/:token`, render commitment hash /
  list hash / revealed seed for giveaways (with a copy button) and the
  verify note; no auth, works outside Telegram.

## Seven new tools (Dec 2026)

Build plan: `SEVEN_TOOLS_PLAN.md`. Data layer (types, pricing caps,
store, `JobKind`, `TelegramApi`, `RouteContext`) landed first; feature
agents own the routes, bot handlers, worker branches and client.

### Pro gating (§1 of the plan)

Gate in services/app with 403 `pro_required` when a Pro feature is used
on a free group. Anti-spam, welcome & rules and the moderation log are
FREE (anti-spam is the acquisition hook); the invite leaderboard is
FREE, the invite contest (prize draw) is PRO; FAQ is FREE up to
`faqRulesLimit` rules per group (10 free, unlimited on Pro).
`PLAN_CAPS` flags (`src/shared/pricing.ts`): `analytics`, `scheduledPosts`,
`paidMembershipConfig`, `inviteContest` (all false on free, true on Pro)
and `faqRulesLimit` (10 free, Infinity on Pro).

### Data model (§3 of the plan)

New tables in `server/src/store.ts` (SQLite + JSON fallback, both
implement every method): `mod_settings` (one row per group, defaults on
first read — anti-spam off, grace 24 h, flood 5 msgs / 10 s, 3 warnings
→ 60-min mute, banned words empty, membership 50 Stars / 30 days),
`mod_warnings`, `mod_log`, `faq_rules`, `message_stats`,
`scheduled_posts`, `memberships`, `invites`.
Store methods (exact names — feature agents depend on them):
`getModSettings` / `updateModSettings`, `addModWarning` /
`listModWarnings` / `countWarnings`, `addModLog` / `listModLog`,
`createFaqRule` / `listFaqRules` / `deleteFaqRule`,
`incrementMessageCount` / `getMessagesPerDay` / `getTopMembers` /
`getBusyHours` / `getInactiveMembers`, `createScheduledPost` /
`listScheduledPosts` / `getScheduledPost` / `updateScheduledPost`,
`upsertMembership` / `getMembership` / `listMemberships`,
`recordInvite` (no-op when the invitee is already recorded) /
`getInviteLeaderboard`.
Shared types (`src/shared/types.ts`): `ModSettingsRow`, `ModWarningRow`,
`ModLogRow`, `FaqRuleRow`, `ScheduledPostRow`, `MembershipRow`,
`InviteRow`, plus DTOs `ModSettingsResponse`, `AnalyticsResponse`,
`ScheduledPostDetail`, `MembershipStatus`, `InviteLeaderboardResponse`,
`ModLogResponse`, `FaqListResponse`.

Documented deviations from the plan (smallest sensible fixes):
- `message_stats` carries an extra `hour` column (UTC hour, 0–23) and
  its key is `(group_id, user_id, day, hour)` instead of the plan's
  day-only key: `getBusyHours` (required by the plan) cannot be computed
  from day-only counts. `incrementMessageCount(groupId, userId, day)`
  keeps its exact 3-arg signature; an optional 4th `hour` argument
  (default: current UTC hour) lets the bot record the exact hour.
- `getInactiveMembers` has no true group roster: Telegram has no
  list-members call for this purpose, so the roster is approximated
  from users known to the group (message history + giveaway/poll/event
  participation). Members who never interacted with any tool or message
  are invisible. `lastActiveAt` is the latest known group-scoped activity
  timestamp (message day → end of that UTC day; else participation
  timestamp). `users.lastSeenAt` is deliberately NOT merged in — it is
  Mini-App-wide and would make a silent member look active.
- `AnalyticsResponse.membersJoined` counts `invites` rows in the window
  only — join events are not stored separately and `users` first-seen is
  not a reliable join signal, so no number is invented.

### Routes (§5 of the plan — exact paths)

`server/src/routes/mod.ts` (tools 1, 2, 7): `GET/PUT
/api/group/:id/mod-settings`, `POST /api/group/:id/lockdown`, `POST
/api/group/:id/verify`, `GET /api/group/:id/rules`, `GET
/api/group/:id/mod-log`, `GET/POST /api/group/:id/faq`, `DELETE
/api/group/:id/faq/:ruleId`.
`server/src/routes/growth.ts` (tools 3, 4 — both Pro): `GET
/api/group/:id/analytics?days=7|30`, `POST/GET /api/group/:id/scheduled-posts`,
`DELETE /api/group/:id/scheduled-posts/:postId`.
`server/src/routes/monetize.ts` (tools 5, 6): `PUT
/api/group/:id/monetization-settings` (Pro), `GET
/api/group/:id/membership`, `POST /api/group/:id/membership/buy`,
`POST /api/group/:id/membership/revoke`, `GET /api/group/:id/invites`,
`POST /api/group/:id/invite-contest/end` (Pro).
Auth: every route needs `x-telegram-init-data`; admin routes use
`requireAdmin`, member routes `requireMember`.

### Job kinds (§3/§7 of the plan)

`JobKind` gains `scheduled_post`, `membership_expiry`,
`invite_contest_end`. Workers: `scheduled_post` sends (and pins) the
post once, never re-sends a `sent` post; `membership_expiry` marks the
membership expired and notifies the user (never removes them from the
group); `invite_contest_end` re-checks the settings flag first and
no-ops when the contest was disabled or its end date changed.

### TelegramApi additions

`deleteMessage`, `restrictChatMember` (permissions subset +
optional `untilDate` Unix timestamp), `banChatMember`,
`unbanChatMember`, `approveChatJoinRequest`, `declineChatJoinRequest`
(interface + `NullTelegramApi` stubs + grammY adapter in `bot.ts`;
writes go through the central send queue). `getChat` is NOT in the
interface — the adapter uses `bot.api.getChat` internally behind the
existing optional `getChatTitle` method, which both adapters implement.
`createBot(token, store)`'s signature is unchanged and no new bot
handlers were added in the data layer — feature agents own those.
