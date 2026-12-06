# Admin Tools — Marketplace Submission Guide

**Prepared:** 6 December 2026 (research via public web search + page fetches; no live
browser, no accounts created, no forms submitted).
**App:** Admin Tools — Mini App link https://t.me/grouptoolkitbot/admintools, bot @grouptoolkitbot.
**Copy source for every listing:** [`localization-pack.md`](localization-pack.md)
(8 languages: en, fa, zh, ru, hi, es, ar, tr — title, tagline, ~500-char
description, 10 feature bullets, category, keywords).
**Icon:** `assets/admin-tools-bot-avatar.png` (512×512 PNG) — the only asset on file.

## Status summary

| # | Marketplace | Status | Why |
|---|---|---|---|
| 1 | TG.app (tg.app) | **READY TO SUBMIT** | Free standard listing; needs Telegram sign-in (user confirms on phone) + screenshots |
| 2 | Telegram Apps Center (tApps, official) | **NEEDS USER ACTION** | Submission goes through @app_moderation_bot / @AppCenterBot inside Telegram — the user must send it himself |
| 3 | Storebot (storebot.me) | **READY TO SUBMIT** | Free basic listing via Submit Bot; paid featured placements skipped |
| 4 | Tongram (tongram.app) | **NEEDS USER ACTION** | Form requires a Telegram channel for the app — no Admin Tools channel exists yet |
| 5 | MiniApps Store (miniapps.store) | **SKIPPED** | Its ownership-claim flow lists the Telegram bot token as a proof option — never share the token |
| 6 | Telemetrio (telemetr.io) | **NO SUBMISSION PATH** | Mini Apps catalog is auto-indexed (4,000+ apps); no self-submit form — check later whether the app appears |
| 7 | tgram.io | **SKIPPED** | Could not verify it as a live, legitimate Mini App directory (no submission page found) |
| 8 | OnlyFoundrs | **SKIPPED** | Paid — $5/month listing (user rule: never pay) |
| 9 | DirectoryTG | **SKIPPED (not yet eligible)** | Free listings require a public item with ≥50 subscribers/members; the app has none yet |
| 10 | miniapps.me | **SKIPPED** | User-rejected: asks for the bot token + 100 Stars |
| 11 | miniTelegram | **UNVERIFIED** | Makers "can submit" per Product Hunt, but no submission URL/process confirmed — check before attempting |
| 12 | TG App Market | **UNVERIFIED** | Has an "Add your app" route per a third-party profile; submission details not verified — low priority |
| 13 | Telegram Mini App Store (official, in-app "Apps" tab) | **NEEDS USER ACTION** | Featuring is Telegram's decision; prerequisite is BotFather setup (Main Mini App + media + Stars) — user-side |

## Blocker that affects ALL marketplaces: screenshots

**No dashboard or tool screenshots exist.** `assets/` contains only the bot avatar
(`admin-tools-bot-avatar.png`, 512×512). TG.app shows up to 6 screenshots per
listing and requires ≥3 for its verified badge; Tongram and the Apps Center also
ask for screenshots. **Do not fake screenshots.** They must be captured from the
live Mini App in a real Telegram session (open the app on a phone or Telegram
Desktop, screenshot each screen). Suggested set (6):
1. Dashboard / home with the 10 tools
2. Giveaway creation + public result page
3. Poll/quiz with leaderboard
4. Event RSVP with capacity + waitlist
5. Anti-spam & auto-mod settings
6. Analytics (or Pro/subscription screen)

Until screenshots exist, TG.app and Tongram submissions are **copy-ready but
cannot be completed**. Storebot (bot directory) can go ahead with just the bot
link + description.

---

## 1. TG.app — READY TO SUBMIT (after screenshots)

- **Submission page:** https://tg.app/become-creator/ (Creator Studio)
- **Cost:** standard listing **free**. Paid products (featured placement, Top by
  Category, verification badge extras, ads) are optional — **do not buy**.
- **Bot token asked?** No evidence of any token request. Sign-in is via Telegram
  login widget only.
- **Login needed?** Yes — sign in with Telegram. The user must confirm the login
  on his phone (Telegram app prompt). A browser agent cannot complete this alone.
- **What it asks for:** public Telegram link, description, screenshots (up to 6;
  ≥3 + complete description + working link + ≥1 review needed later for the
  verified badge), category. TG.app has 12 categories incl. **Tools** — use that.
  Short description shown in listings is ~150 chars — use the tagline.
- **Review time:** a few business days (their ASO guide says 24–48 h).
- **Exact steps for the browser agent:**
  1. Open https://tg.app/become-creator/ and click "Sign in with Telegram".
  2. User confirms the Telegram login on his phone.
  3. In Creator Studio, submit the Mini App: link
     `https://t.me/grouptoolkitbot/admintools`, title "Admin Tools", category
     **Tools**, short description = English tagline, full description = English
     description from the localization pack, upload the 6 screenshots.
  4. Submit and note the review/pending state; report the listing URL back.
  5. If any field asks for the bot token, payment, or Stars — **stop and report**;
     do not proceed.
- **Still needed from the user:** Telegram login confirmation on his phone;
  screenshots (see blocker above).

## 2. Telegram Apps Center (tApps, official) — NEEDS USER ACTION

- **Entry points:** https://www.tapps.center/ (web catalog) and in Telegram via
  the Apps Center bot — sources name **@app_moderation_bot** as the submission
  bot (older TON docs) and **@AppCenterBot** as the current submission route
  (2026 guides). The browser agent must verify which bot is live before acting.
- **Cost:** free. Every app undergoes a security check.
- **Bot token asked?** No — submission is a chat with the moderation bot; the
  token is never handed over. (BotFather registration is a prerequisite, already
  done — the bot exists.)
- **Login needed?** Yes — this happens inside the user's own Telegram account.
  A browser agent cannot do it unless it is operating the user's Telegram Web
  session, which is user-side.
- **What it asks for:** app description (mirrors the BotFather metadata fields),
  category, screenshots/icon, location tag. Use the English pack copy.
- **Exact steps for the user (browser agent cannot do this):**
  1. In Telegram, open @AppCenterBot (verify it is the official one; fall back to
     @app_moderation_bot if the former does not respond as the submission bot).
  2. Start the submission flow and paste: Mini App link, title "Admin Tools",
     English description from the localization pack, category (Tools/Utility),
     screenshots.
  3. Wait for moderation feedback; fix any comments and resubmit if asked.
- **Also do in BotFather first (user-side, @BotFather):** set the bot's About text,
  Description, description picture, command menu and the Main Mini App menu
  button — the Apps Center submission mirrors these fields, and good BotFather
  metadata is also what feeds Telegram's own search/Apps tab.

## 3. Storebot (storebot.me) — READY TO SUBMIT

- **Submission page:** https://storebot.me/ — "Submit Bot" link (bot directory,
  categories incl. Tools; self-described "world's largest bot directory").
- **Cost:** basic listing **free**. Featured placement is paid ($200/month category,
  $500/month homepage, per public pricing) — **do not buy**.
- **Bot token asked?** No evidence of any token request; submission is a web form
  (/add command in their Telegram bot is an alternative route).
- **Login needed?** Likely a free Storebot account (email sign-up). If sign-up
  needs an email confirmation, use the user's email only with his approval and
  report it — do not invent an account.
- **What it asks for:** bot name, @handle, short description, category (Tools).
  Use the English tagline + description from the pack; link
  https://t.me/grouptoolkitbot.
- **Exact steps for the browser agent:**
  1. Open https://storebot.me/ and click Submit Bot.
  2. Create a free account only if required; fill in bot @grouptoolkitbot, title
     "Admin Tools", category Tools, English copy from the pack.
  3. Submit; note any review/pending state and report the listing URL back.
  4. If any field asks for the bot token or payment — **stop and report**.
- **Still needed from the user:** nothing, unless account sign-up needs his email
  confirmation (then he clicks the confirmation link).

## 4. Tongram (tongram.app) — NEEDS USER ACTION

- **Submission page:** tongram.app — "Submit App" page (web form) or in-Telegram
  via the Tongram App Center (join the Tongram community chat → App Launch
  Center → Submit Your App at the bottom).
- **Cost:** no fee found for standard submission.
- **Bot token asked?** No evidence of any token request.
- **Login needed?** Telegram account (in-app route) or web form.
- **What it asks for:** app name, website (optional — none exists; leave blank),
  category (Productivity / Social / Entertainment / Games — use **Productivity**),
  caption (short summary — use the tagline), social links incl. **Telegram channel
  (required)**, Telegram bot, app icon (PNG/JPG ≤ 10 MB — the 512×512 avatar
  qualifies), images.
- **Blocker:** the form requires a Telegram channel for the app, and no Admin
  Tools channel exists. **The user must create a channel first** (e.g.
  @grouptoolkit or similar) or the browser agent must check whether the field
  can be left blank — do not invent a channel link.
- **Exact steps once the channel exists:**
  1. Open the Tongram Submit App page (or the in-Telegram route).
  2. Fill in: name "Admin Tools", category Productivity, caption = English
     tagline, Telegram channel = the new channel, bot = @grouptoolkitbot,
     upload the avatar as icon + screenshots when available.
  3. Submit; note the review state and report back.

## 5. MiniApps Store (miniapps.store) — SKIPPED

- **Why skipped:** the site's "Claim Your App" flow explicitly lists "Telegram
  bot token" as a proof-of-ownership option ("Provide proof of ownership
  (Telegram bot token, website access, etc.)"). Per the user's standing rule the
  bot token is never given to anyone, so this marketplace is not used.
- **Note for the parent:** the plain "Submit App" form (account sign-up by
  email/Google/Telegram login; review usually within 48 h) was not verified
  token-free — the claim flow is the only place the token appears, and claiming
  is only needed for apps already listed. If the parent wants this revisited, a
  browser agent may open the Submit App form and **abort immediately if any field
  asks for the token**; the claim flow must never be used with the token option.
- **Submission page (for reference only):** https://www.miniapps.store/store-guide

## 6. Telemetrio (telemetr.io) — NO SUBMISSION PATH

- The Mini Apps catalog (4,000+ apps) is auto-indexed from Telegram activity;
  no self-submission form was found. Nothing to submit. **Action:** after the
  app is live and linked from groups/channels, check telemetr.io's Mini Apps
  catalog search for "Admin Tools" / @grouptoolkitbot and record whether it
  appears. No account, no token, no payment involved.

## 7–12. Skipped / unverified — no action now

- **tgram.io — SKIPPED:** no verifiable live directory or submission page found
  in search; do not submit to an unverified lookalike.
- **OnlyFoundrs — SKIPPED:** listing costs $5/month (paid; user rule: never pay).
- **DirectoryTG — SKIPPED (not yet eligible):** free listings require a public
  item with ≥50 subscribers/members; revisit once the bot/channel passes 50.
- **miniapps.me — SKIPPED:** user-rejected (asks for bot token + 100 Stars).
- **miniTelegram — UNVERIFIED:** Product Hunt page says makers can submit, but no
  submission URL or process could be confirmed. Browser agent may check
  https://www.producthunt.com/p/minitelegram/minitelegram for a link to the real
  site; do not submit until the process is confirmed free and token-free.
- **TG App Market — UNVERIFIED:** third-party profile mentions an "Add your app"
  route and free directory use, but no submission form was verified. Low
  priority; check before attempting.
- **Telegram Mini App Store (official in-app "Apps" tab) — NEEDS USER ACTION:**
  there is no submission form; Telegram features apps itself. Improve the odds
  via @BotFather: enable the Main Mini App, add high-quality media/demos, and
  keep Stars payments (already the case — Pro is 150 Stars/month). Treat as
  "may happen", not a plan.

## What a browser-capable agent still has to do (checklist)

- [ ] **TG.app:** sign in with Telegram (user confirms on phone) → Creator Studio
      → submit with pack copy + 6 screenshots → report listing URL + review state.
- [ ] **Storebot:** open Submit Bot → free account if required → submit with pack
      copy → report listing URL + review state.
- [ ] **Tongram:** only after the user creates an app Telegram channel → fill the
      Submit App form with pack copy + icon + screenshots → report back.
- [ ] **Apps Center:** verify whether @AppCenterBot or @app_moderation_bot is the
      live submission bot, then hand the exact steps + copy to the user (user-side
      in Telegram).
- [ ] **Screenshots (blocks TG.app + Tongram):** capture 6 real screenshots from
      the live Mini App in a Telegram session — do not fabricate.
- [ ] **Do NOT touch:** miniapps.store claim flow, miniapps.me, OnlyFoundrs,
      tgram.io. **Abort any form** that asks for the bot token or any payment.
- [ ] **Before publishing any listing that says "8 languages":** confirm ru/zh/hi
      have actually shipped in the Mini App (`src/shared/i18n/` currently has
      fa/en/ar/tr/es only) — otherwise say "5 languages".

## Sources checked (6 Dec 2026)

- TG.app FAQ / become-creator / creators page / ASO guide: https://tg.app/faq/,
  https://tg.app/become-creator/, https://tg.app/for/mini-app-creators/
- MiniApps Store guide + claim flow: https://www.miniapps.store/store-guide,
  https://www.miniapps.store/claim-app
- Tongram submission guide: https://tongram.app/news/how-to-submit-your-mini-app-and-d-app-on-tongram-app-store-a-complete-step-by-step-guide
- Telegram Apps Center: TON docs publishing guide
  (github.com/ton-community/ton-docs, publishing.mdx), AdsGram overview,
  Autogram 2026 SEO guide (autogram.ninja)
- Storebot: https://storebot.me/ (+ Nov 2026 third-party launch guide and
  Apr 2026 pricing survey: featured $200/$500 per month)
- Telemetrio: telemetr.io Mini Apps catalog announcement + Bellingcat toolkit
  profile (4,000+ apps, auto-indexed, no submit form found)
- OnlyFoundrs: https://onlyfoundrs.com/lp/telegram-mini-app-directory ($5/mo)
- miniTelegram: https://www.producthunt.com/p/minitelegram/minitelegram
