import express, { type NextFunction, type Request, type Response } from 'express';
import type { LanguageCode } from '../../src/shared/languages.js';
import { PRO_INVOICE_DESCRIPTION, PRO_INVOICE_TITLE, PRO_PRICE_STARS } from '../../src/shared/pricing.js';
import type {
  DashboardResponse,
  EventDetail,
  EventRow,
  GiveawayDetail,
  GiveawayRow,
  MyGroupsResponse,
  PollDetail,
  PollRow,
  SubscriptionResponse,
} from '../../src/shared/types.js';
import { validateInitData, type ValidatedInitData } from './auth.js';
import { registerModRoutes } from './routes/mod.js';
import { createBot, publishToolMessage, refreshToolMessage, telegramApiFromBot } from './bot.js';
import type { Config } from './config.js';
import { createStarsInvoice } from './payments.js';
import { asyncHandler, type AuthedRequest, type RouteContext } from './routeContext.js';
import {
  ApiError,
  NullTelegramApi,
  cancelEvent,
  cancelGiveaway,
  claimGiveaway,
  createEvent,
  createGiveaway,
  createPoll,
  effectivePlan,
  enterGiveaway,
  eventCounts,
  eventCsv,
  isGroupAdmin,
  isGroupMember,
  parseEventInput,
  parseGiveawayInput,
  parseLanguage,
  parsePollInput,
  pollCounts,
  pollCsv,
  quizLeaderboard,
  refundSubscription,
  runGiveawayDraw,
  setRsvp,
  startTrial,
  subscriptionPayload,
  subscriptionResponse,
  votePoll,
  withdrawGiveaway,
  type TelegramApi,
} from './services.js';
import type { Store } from './store.js';
import { runDueJobs, notifyGiveawayWinners, scheduleReplacementCheck } from './worker.js';
import { registerGrowthRoutes } from './routes/growth.js';
import { registerMonetizeRoutes } from './routes/monetize.js';

export type { AuthedRequest, RouteContext };

const DEV_USER: ValidatedInitData = {
  user: { id: 1, firstName: 'Dev' },
  authDate: Math.floor(Date.now() / 1000),
};

export interface AppOptions {
  telegramApi?: TelegramApi;
}

export function createApp(
  config: Config,
  store: Store,
  options: AppOptions = {},
): express.Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // --- CORS (Kalameh pattern) ----------------------------------------------
  const allowedOrigins = new Set(config.corsOrigins);
  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin && (allowedOrigins.size === 0 || allowedOrigins.has(origin))) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
    }
    res.header('Access-Control-Allow-Headers', 'Content-Type, x-telegram-init-data');
    res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // --- simple per-user rate limit on mutating API routes --------------------
  const rateWindow = new Map<string, { count: number; resetAt: number }>();
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET') return next();
    const key = `${req.ip ?? 'unknown'}:${req.path}`;
    const now = Date.now();
    const entry = rateWindow.get(key);
    if (!entry || entry.resetAt <= now) {
      rateWindow.set(key, { count: 1, resetAt: now + 60_000 });
      return next();
    }
    entry.count += 1;
    if (entry.count > 200) {
      res.status(429).json({ error: 'rate_limited' });
      return;
    }
    next();
  });

  const bot = config.botToken ? createBot(config.botToken, store) : null;
  const api: TelegramApi = options.telegramApi ?? (bot ? telegramApiFromBot(bot) : NullTelegramApi);

  // Dev bypass (local testing only): the fixed dev user is treated as a
  // group admin and member, because there is no live Telegram to ask.
  const isDevUser = (valid: ValidatedInitData): boolean =>
    config.devBypassAuth && valid.user.id === DEV_USER.user.id;

  // --- auth ------------------------------------------------------------------
  function auth(req: AuthedRequest): ValidatedInitData | null {
    const initData = req.header('x-telegram-init-data') ?? '';
    if (initData && config.botToken) {
      const valid = validateInitData(initData, config.botToken);
      if (valid) return valid;
    }
    if (config.devBypassAuth) return DEV_USER;
    return null;
  }

  function requireAuth(req: AuthedRequest, res: Response): ValidatedInitData | null {
    const valid = auth(req);
    if (!valid) {
      res.status(401).json({ error: 'unauthorized' });
      return null;
    }
    return valid;
  }

  function touchUser(valid: ValidatedInitData): void {
    store.upsertUser({
      id: valid.user.id,
      firstName: valid.user.firstName,
      username: valid.user.username ?? null,
    });
  }

  async function requireAdmin(
    req: AuthedRequest,
    res: Response,
    groupId: number,
  ): Promise<ValidatedInitData | null> {
    const valid = requireAuth(req, res);
    if (!valid) return null;
    touchUser(valid);
    if (isDevUser(valid)) return valid;
    if (!(await isGroupAdmin(api, groupId, valid.user.id))) {
      res.status(403).json({ error: 'not_admin' });
      return null;
    }
    return valid;
  }

  async function requireMember(
    req: AuthedRequest,
    res: Response,
    groupId: number,
  ): Promise<ValidatedInitData | null> {
    const valid = requireAuth(req, res);
    if (!valid) return null;
    touchUser(valid);
    if (isDevUser(valid)) return valid;
    const member = await isGroupMember(api, groupId, valid.user.id);
    if (member !== true) {
      res.status(403).json({ error: 'not_member' });
      return null;
    }
    return valid;
  }

  function parseGroupId(req: AuthedRequest): number | null {
    const raw = req.params.id ?? req.query.groupId;
    if (typeof raw !== 'string') return null;
    const id = Number(raw);
    return Number.isInteger(id) ? id : null;
  }

  function handleServiceError(err: unknown, res: Response): void {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: err.code });
      return;
    }
    throw err;
  }

  // Shared plumbing for the new-tool route modules (see routeContext.ts).
  // Feature agents add ONE import + ONE registerXRoutes(app, ctx) line
  // each in the marked mount block below — no other app.ts edits.
  const ctx: RouteContext = {
    config,
    store,
    api,
    requireAdmin,
    requireMember,
    parseGroupId,
    handleServiceError,
    asyncHandler,
    isDevUser,
    touchUser,
  };

  // --- detail builders -------------------------------------------------------
  // Mutation endpoints return the same detail DTO as the GET endpoints, so
  // the client can replace its state with the response instead of
  // refetching (and never receives a bare { ok: true } where it expects a
  // detail object).

  function buildGiveawayDetail(store: Store, giveaway: GiveawayRow, userId: number): GiveawayDetail {
    const entries = store.listGiveawayEntries(giveaway.id);
    // The seed stays secret until after the draw.
    const safe: GiveawayDetail['giveaway'] =
      giveaway.status === 'drawn' ? giveaway : { ...giveaway, seed: '' };
    return {
      giveaway: safe,
      entries,
      myEntry: entries.find((e) => e.userId === userId) ?? null,
      eligibleCount: entries.filter((e) => e.status === 'valid').length,
    };
  }

  async function buildPollDetail(
    store: Store,
    api: TelegramApi,
    poll: PollRow,
    valid: ValidatedInitData,
  ): Promise<PollDetail> {
    const { counts, totalVotes } = pollCounts(store, poll);
    const isAdmin = isDevUser(valid) || (await isGroupAdmin(api, poll.groupId, valid.user.id));
    // Anonymous polls never return voter identities, not even to admins.
    const myVote = poll.anonymous ? null : store.getPollVote(poll.id, valid.user.id);
    // Raw counts only to admins; everyone else sees live percentages.
    const visibleCounts = isAdmin
      ? counts
      : counts.map((c) => (totalVotes === 0 ? 0 : Math.round((c / totalVotes) * 100)));
    return {
      poll:
        poll.closed || poll.kind !== 'quiz'
          ? poll
          : { ...poll, correctOption: null },
      counts: visibleCounts,
      totalVotes,
      myVote,
      leaderboard: poll.closed ? quizLeaderboard(store, poll) : null,
    };
  }

  function buildEventDetail(store: Store, event: EventRow, userId: number): EventDetail {
    return {
      event,
      counts: eventCounts(store, event.id),
      myRsvp: store.getEventRsvp(event.id, userId),
      attendees: store.listEventRsvps(event.id).map((r) => ({
        userId: r.userId,
        firstName: r.firstName,
        status: r.status,
      })),
    };
  }

  // --- health ------------------------------------------------------------------
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // --- dashboard ---------------------------------------------------------------
  app.get(
    '/api/dashboard',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (!isDevUser(valid) && !(await isGroupAdmin(api, groupId, valid.user.id))) {
        res.status(403).json({ error: 'not_admin' });
        return;
      }
      const now = new Date();
      const body: DashboardResponse = {
        group: {
          id: group.id,
          title: group.title,
          plan: effectivePlan(group, now),
          defaultLanguage: group.defaultLanguage,
          timezone: group.timezone,
          subscriptionEndsAt: group.subscriptionEndsAt,
          onTrial:
            group.trialEndsAt !== null && group.trialEndsAt > now.toISOString(),
          isAdmin: true,
        },
        tools: store.getGroupTools(groupId),
      };
      res.json(body);
    }),
  );

  // --- group settings / subscription -------------------------------------------
  app.post(
    '/api/group/:id/language',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        const language = parseLanguage(req.body);
        store.updateGroup(groupId, { defaultLanguage: language });
        const updated = store.getGroup(groupId);
        res.json(updated);
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/group/:id/subscription',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const body: SubscriptionResponse = subscriptionResponse(store, group);
      res.json(body);
    }),
  );

  app.post(
    '/api/group/:id/trial',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        const updated = startTrial(store, group);
        res.json(subscriptionResponse(store, updated));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/group/:id/subscribe',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (!config.botToken) {
        res.status(503).json({ error: 'payment_failed' });
        return;
      }
      const payload = subscriptionPayload(groupId);
      const now = new Date();
      const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const paymentId = store.addPayment({
        groupId,
        payerUserId: valid.user.id,
        amountStars: PRO_PRICE_STARS,
        chargeId: '',
        periodStartAt: now.toISOString(),
        periodEndAt: periodEnd.toISOString(),
        status: 'issued',
        payload,
      });
      try {
        const invoiceLink = await createStarsInvoice(
          config.botToken,
          PRO_INVOICE_TITLE,
          PRO_INVOICE_DESCRIPTION,
          payload,
          PRO_PRICE_STARS,
        );
        res.json({ invoiceLink, paymentId });
      } catch (err) {
        console.error('[admin-tools] createInvoiceLink failed:', err);
        res.status(502).json({ error: 'payment_failed' });
      }
    }),
  );

  app.post(
    '/api/group/:id/refund',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const chargeId = typeof req.body?.chargeId === 'string' ? req.body.chargeId : '';
      if (!chargeId) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      try {
        const updated = await refundSubscription(store, api, group, chargeId);
        res.json(subscriptionResponse(store, updated));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/group/:id/delete',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      store.deleteGroupData(groupId);
      res.json({ ok: true });
    }),
  );

  // --- giveaways ---------------------------------------------------------------
  app.post(
    '/api/group/:id/giveaways',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        const input = parseGiveawayInput(req.body);
        const row = createGiveaway(store, group, valid.user.id, input);
        // Publish the tool message in the group. The row is saved either
        // way; `published` tells the Mini App whether the group message
        // actually went out so it can warn the admin when it did not.
        let published = false;
        try {
          published = await publishToolMessage(api, store, 'giveaway', row.id, group);
        } catch (err) {
          console.error('[admin-tools] publish giveaway message failed:', err);
        }
        res.status(201).json({ ...row, published });
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/giveaways/:id',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const member = await requireMember(req, res, giveaway.groupId);
      if (!member) return;
      res.json(buildGiveawayDetail(store, giveaway, valid.user.id));
    }),
  );

  app.post(
    '/api/giveaways/:id/enter',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        await enterGiveaway(store, api, giveaway, {
          id: valid.user.id,
          firstName: valid.user.firstName,
          username: valid.user.username ?? null,
        });
        const group = store.getGroup(giveaway.groupId);
        if (group) {
          void refreshToolMessage(api, store, 'giveaway', id, group).catch(
            () => undefined,
          );
        }
        res.json(buildGiveawayDetail(store, store.getGiveaway(id) ?? giveaway, valid.user.id));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/giveaways/:id/withdraw',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        withdrawGiveaway(store, giveaway, valid.user.id);
        const group = store.getGroup(giveaway.groupId);
        if (group) {
          void refreshToolMessage(api, store, 'giveaway', id, group).catch(
            () => undefined,
          );
        }
        res.json(buildGiveawayDetail(store, store.getGiveaway(id) ?? giveaway, valid.user.id));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/giveaways/:id/claim',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        claimGiveaway(store, giveaway, valid.user.id);
        res.json(buildGiveawayDetail(store, store.getGiveaway(id) ?? giveaway, valid.user.id));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/giveaways/:id/cancel',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const valid = await requireAdmin(req, res, giveaway.groupId);
      if (!valid) return;
      try {
        const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
        cancelGiveaway(store, giveaway, reason);
        const group = store.getGroup(giveaway.groupId);
        if (group) {
          void refreshToolMessage(api, store, 'giveaway', giveaway.id, group).catch(
            () => undefined,
          );
        }
        res.json(buildGiveawayDetail(store, store.getGiveaway(id) ?? giveaway, valid.user.id));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/giveaways/:id/run-early',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const giveaway = store.getGiveaway(id);
      if (!giveaway) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const valid = await requireAdmin(req, res, giveaway.groupId);
      if (!valid) return;
      try {
        const outcome = await runGiveawayDraw(store, api, id, new Date(), { retryDelayMs: 0 });
        if (outcome.status === 'deferred') {
          res.status(503).json({ error: 'generic' });
          return;
        }
        const drawn = store.getGiveaway(id);
        if (drawn && outcome.status === 'drawn') {
          scheduleReplacementCheck(store, drawn);
          await notifyGiveawayWinners(api, store, giveaway, outcome.winners);
          const group = store.getGroup(giveaway.groupId);
          if (group) {
            await refreshToolMessage(api, store, 'giveaway', id, group);
          }
        }
        res.json(buildGiveawayDetail(store, store.getGiveaway(id) ?? giveaway, valid.user.id));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  // --- polls ---------------------------------------------------------------------
  app.post(
    '/api/group/:id/polls',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        const input = parsePollInput(req.body);
        const row = createPoll(store, group, valid.user.id, input);
        let published = false;
        try {
          published = await publishToolMessage(api, store, 'poll', row.id, group);
        } catch (err) {
          console.error('[admin-tools] publish poll message failed:', err);
        }
        res.status(201).json({ ...row, published });
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/polls/:id',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const poll = store.getPoll(id);
      if (!poll) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const member = await requireMember(req, res, poll.groupId);
      if (!member) return;
      res.json(await buildPollDetail(store, api, poll, valid));
    }),
  );

  app.post(
    '/api/polls/:id/vote',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const poll = store.getPoll(id);
      if (!poll) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const member = await requireMember(req, res, poll.groupId);
      if (!member) return;
      try {
        const choices = Array.isArray(req.body?.choices) ? (req.body.choices as number[]) : [];
        const answerMs = typeof req.body?.answerMs === 'number' ? req.body.answerMs : 0;
        votePoll(store, poll, { id: valid.user.id, firstName: valid.user.firstName }, choices, answerMs);
        const group = store.getGroup(poll.groupId);
        if (group) {
          void refreshToolMessage(api, store, 'poll', id, group).catch(
            () => undefined,
          );
        }
        res.json(await buildPollDetail(store, api, store.getPoll(id) ?? poll, valid));
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/polls/:id/csv',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const poll = store.getPoll(id);
      if (!poll) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const valid = await requireAdmin(req, res, poll.groupId);
      if (!valid) return;
      const group = store.getGroup(poll.groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (effectivePlan(group) !== 'pro') {
        res.status(403).json({ error: 'generic' });
        return;
      }
      const csv = pollCsv(store, poll);
      res.header('Content-Type', 'text/csv; charset=utf-8');
      res.header('Content-Disposition', `attachment; filename="poll-${id}.csv"`);
      res.send(csv);
    }),
  );

  // --- events ----------------------------------------------------------------------
  app.post(
    '/api/group/:id/events',
    asyncHandler(async (req, res) => {
      const groupId = parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      try {
        const input = parseEventInput(req.body);
        const row = createEvent(store, group, valid.user.id, input);
        let published = false;
        try {
          published = await publishToolMessage(api, store, 'event', row.id, group);
        } catch (err) {
          console.error('[admin-tools] publish event message failed:', err);
        }
        res.status(201).json({ ...row, published });
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/events/:id',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const event = store.getEvent(id);
      if (!event) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const member = await requireMember(req, res, event.groupId);
      if (!member) return;
      res.json(buildEventDetail(store, event, valid.user.id));
    }),
  );

  app.post(
    '/api/events/:id/rsvp',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const event = store.getEvent(id);
      if (!event) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const member = await requireMember(req, res, event.groupId);
      if (!member) return;
      try {
        const status = req.body?.status as string;
        if (status !== 'coming' && status !== 'maybe' && status !== 'not_coming') {
          res.status(400).json({ error: 'invalid_input' });
          return;
        }
        const result = setRsvp(store, event, {
          id: valid.user.id,
          firstName: valid.user.firstName,
          username: valid.user.username ?? null,
        }, status);
        if (result.promotedUserId !== null) {
          void api
            .sendMessage(result.promotedUserId, 'A spot opened up — you are in!')
            .catch(() => undefined);
        }
        const group = store.getGroup(event.groupId);
        if (group) {
          void refreshToolMessage(api, store, 'event', id, group).catch(
            () => undefined,
          );
        }
        res.json({
          ...buildEventDetail(store, store.getEvent(id) ?? event, valid.user.id),
          waitlisted: result.status === 'waitlist',
          waitlistPosition: result.waitlistPosition,
        });
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.post(
    '/api/events/:id/cancel',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const event = store.getEvent(id);
      if (!event) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const valid = await requireAdmin(req, res, event.groupId);
      if (!valid) return;
      try {
        cancelEvent(store, event);
        // Announce in the group + privately to coming/maybe (best effort).
        const group = store.getGroup(event.groupId);
        if (group) {
          void api
            .sendMessage(group.id, `Event cancelled: ${event.title}`)
            .catch(() => undefined);
          for (const rsvp of store.listEventRsvps(id)) {
            if (rsvp.status === 'coming' || rsvp.status === 'maybe') {
              void api
                .sendMessage(rsvp.userId, `Event cancelled: ${event.title}`)
                .catch(() => undefined);
            }
          }
          void refreshToolMessage(api, store, 'event', id, group).catch(
            () => undefined,
          );
        }
        res.json(store.getEvent(id) ?? event);
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/events/:id/csv',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const event = store.getEvent(id);
      if (!event) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const valid = await requireAdmin(req, res, event.groupId);
      if (!valid) return;
      const group = store.getGroup(event.groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (effectivePlan(group) !== 'pro') {
        res.status(403).json({ error: 'generic' });
        return;
      }
      const csv = eventCsv(store, event);
      res.header('Content-Type', 'text/csv; charset=utf-8');
      res.header('Content-Disposition', `attachment; filename="event-${id}.csv"`);
      res.send(csv);
    }),
  );

  // --- me ----------------------------------------------------------------------------
  app.post(
    '/api/me/language',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      try {
        const language: LanguageCode = parseLanguage(req.body);
        store.upsertUser({
          id: valid.user.id,
          firstName: valid.user.firstName,
          username: valid.user.username ?? null,
          language,
        });
        res.json({ ok: true, language });
      } catch (err) {
        handleServiceError(err, res);
      }
    }),
  );

  app.get(
    '/api/me/data',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      res.json({ counts: store.getUserDataSummary(valid.user.id) });
    }),
  );

  // Groups the caller can administer: the bot must still be a member
  // (stored status, kept by my_chat_member) and the caller must be an
  // admin/creator right now (verified live via getChatMember, same as
  // the dashboard's admin check). Titles + plan only — no user ids.
  app.get(
    '/api/me/groups',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      touchUser(valid);
      const groups: MyGroupsResponse['groups'] = [];
      for (const group of store.listGroups()) {
        if (group.status !== 'active') continue;
        const isAdmin =
          isDevUser(valid) ||
          (await isGroupAdmin(api, group.id, valid.user.id));
        if (!isAdmin) continue;
        groups.push({
          id: group.id,
          title: group.title,
          plan: effectivePlan(group),
          defaultLanguage: group.defaultLanguage,
        });
      }
      res.json({ groups } satisfies MyGroupsResponse);
    }),
  );

  app.delete(
    '/api/me/data',
    asyncHandler(async (req, res) => {
      const valid = requireAuth(req, res);
      if (!valid) return;
      store.deleteUserData(valid.user.id);
      res.json({ ok: true });
    }),
  );

  // --- public result pages (no auth) ---------------------------------------------------
  app.get(
    '/r/:token',
    asyncHandler(async (req, res) => {
      const token = req.params.token as string;
      const giveaway = store.getGiveawayByToken(token);
      if (giveaway) {
        const group = store.getGroup(giveaway.groupId);
        const entries = store.listGiveawayEntries(giveaway.id);
        const winners = entries
          .filter((e) => e.prizeRole === 'winner')
          .map((e) => ({ firstName: e.firstName }));
        const reserves = entries
          .filter((e) => e.prizeRole === 'reserve')
          .map((e) => ({ firstName: e.firstName }));
        const replaced = entries
          .filter((e) => e.ineligibleReason === 'unclaimed_48h')
          .map((e) => ({ firstName: e.firstName, reason: 'unclaimed_48h' }));
        res.json({
          kind: 'giveaway',
          title: giveaway.title,
          status: giveaway.status,
          commitmentHash: giveaway.seedCommitment,
          listHash: giveaway.listHash,
          revealedSeed: giveaway.status === 'drawn' ? giveaway.seed : null,
          winners,
          reserves,
          replaced,
          cancelReason: giveaway.cancelReason,
          branding: group ? effectivePlan(group) !== 'pro' : true,
        });
        return;
      }
      const poll = store.getPollByToken(token);
      if (poll) {
        const group = store.getGroup(poll.groupId);
        const { counts, totalVotes } = pollCounts(store, poll);
        res.json({
          kind: 'poll',
          title: poll.question,
          status: poll.closed ? 'closed' : 'active',
          results: poll.options.map((option, i) => ({
            option,
            votes: counts[i] ?? 0,
            pct: totalVotes === 0 ? 0 : Math.round(((counts[i] ?? 0) / totalVotes) * 100),
          })),
          totalVotes,
          correctOption: poll.closed ? poll.correctOption : null,
          explanation: poll.closed ? poll.explanation : null,
          // Public page: display names only, never numeric user ids.
          leaderboard: poll.closed
            ? (quizLeaderboard(store, poll) ?? []).map(({ firstName, points }) => ({
                firstName,
                points,
              }))
            : null,
          branding: group ? effectivePlan(group) !== 'pro' : true,
        });
        return;
      }
      const event = store.getEventByToken(token);
      if (event) {
        const group = store.getGroup(event.groupId);
        const attendees = store.listEventRsvps(event.id).map((r) => ({
          firstName: r.firstName,
          status: r.status,
        }));
        res.json({
          kind: 'event',
          title: event.title,
          status: event.cancelled ? 'cancelled' : 'active',
          attendees,
          counts: eventCounts(store, event.id),
          branding: group ? effectivePlan(group) !== 'pro' : true,
        });
        return;
      }
      res.status(404).json({ error: 'not_found' });
    }),
  );

  // --- new-tool routes (one register call per module) ---
  // Feature agents add exactly one line each here, e.g.:
  //   registerModRoutes(app, ctx);      // tools 1, 2, 7 — server/src/routes/mod.ts
  //   registerGrowthRoutes(app, ctx);   // tools 3, 4 — server/src/routes/growth.ts
  //   registerMonetizeRoutes(app, ctx); // tools 5, 6 — server/src/routes/monetize.ts
  registerModRoutes(app, ctx); // tools 1, 2, 7 — server/src/routes/mod.ts
  registerGrowthRoutes(app, ctx); // tools 3, 4 — server/src/routes/growth.ts
  registerMonetizeRoutes(app, ctx); // tools 5, 6 — server/src/routes/monetize.ts
  void ctx;

  // --- cron / worker ---------------------------------------------------------------------
  app.post(
    '/api/cron/run',
    asyncHandler(async (req, res) => {
      if (!config.cronSecret) {
        res.sendStatus(404);
        return;
      }
      const secret = req.header('x-cron-secret');
      if (secret !== config.cronSecret) {
        res.sendStatus(403);
        return;
      }
      const stats = await runDueJobs(store, api);
      res.json({ ok: true, ...stats });
    }),
  );

  // --- Telegram webhook (only when a bot token is configured) ------------------------------
  if (bot) {
    app.post(
      '/telegram/webhook',
      asyncHandler(async (req, res) => {
        if (config.webhookSecret) {
          const secret = req.header('x-telegram-bot-api-secret-token');
          if (secret !== config.webhookSecret) {
            res.sendStatus(403);
            return;
          }
        }
        await bot.handleUpdate(req.body);
        res.sendStatus(200);
      }),
    );
  }

  // --- error handler ------------------------------------------------------------------------
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[admin-tools] error:', err);
    res.status(500).json({ error: 'internal' });
  });

  return app;
}
