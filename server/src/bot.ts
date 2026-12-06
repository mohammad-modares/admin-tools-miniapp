/**
 * Telegram bot (grammY): commands, group membership events, tool-message
 * callbacks, Stars payments.
 *
 * Privacy Mode ON: the bot never reads ordinary group message text — there
 * is no `bot.on('message')` handler for group text and no message-text
 * storage. Only commands addressed to it, replies to its own messages
 * (callbacks), membership events and payments.
 *
 * All sendMessage / editMessageText calls go through one central queue
 * (Bot API limits, ~30 msg/s; 429 back-off with retry_after). Group tool
 * message edits are throttled to at most one per tool message per 30 s
 * (coalesced in memory).
 */
import { Bot, GrammyError, InlineKeyboard } from 'grammy';
import { matchLanguageCode, type LanguageCode } from '../../src/shared/languages.js';
import { t } from '../../src/shared/i18n/index.js';
import { REMOVED_GROUP_RETENTION_DAYS } from '../../src/shared/pricing.js';
import type { EventRow, GiveawayRow, GroupRow, ModSettingsRow, PollRow } from '../../src/shared/types.js';
import {
  activateSubscription,
  enterGiveaway,
  eventCounts,
  isGroupAdmin,
  planCaps,
  pollCounts,
  quizLeaderboard,
  resolveUserLanguage,
  setRsvp,
  votePoll,
  withdrawGiveaway,
  type ChatMemberInfo,
  type ChatPermissions,
  type InlineKeyboardMarkup,
  type SendMessageOptions,
  type TelegramApi,
} from './services.js';
import { activateMembership } from './membership.js';
import type { Store } from './store.js';
import {
  MUTED_PERMISSIONS,
  canSendFaqReply,
  clearFaqRateLimits,
  clearFloodWindows,
  clearMemberJoins,
  findBannedWord,
  hasLinkOrForward,
  isFlood,
  isWithinGracePeriod,
  matchFaq,
  recordMemberJoin,
  recordWarningAndEscalate,
} from './mod.js';
import {
  addPendingVerification,
  clearPendingVerifications,
} from './pendingVerifications.js';

// ---------------------------------------------------------------------------
// Central send queue (Bot API rate limits)
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryAfterMs(err: unknown): number | null {
  if (err instanceof GrammyError && err.error_code === 429) {
    const retryAfter = (err.parameters as { retry_after?: number } | undefined)?.retry_after;
    if (typeof retryAfter === 'number') return retryAfter * 1000;
    return 1000;
  }
  return null;
}

class SendQueue {
  private tail: Promise<void> = Promise.resolve();
  private lastAt = 0;

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(async () => {
      const wait = 40 - (Date.now() - this.lastAt);
      if (wait > 0) await sleep(wait);
      this.lastAt = Date.now();
      try {
        return await fn();
      } catch (err) {
        const backoff = retryAfterMs(err);
        if (backoff !== null) {
          await sleep(backoff);
          this.lastAt = Date.now();
          return fn();
        }
        throw err;
      }
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

const queues = new WeakMap<Bot, SendQueue>();

function queueFor(bot: Bot): SendQueue {
  let q = queues.get(bot);
  if (!q) {
    q = new SendQueue();
    queues.set(bot, q);
  }
  return q;
}

/**
 * A `TelegramApi` backed by a grammY Bot. All sends go through the
 * central queue; getChatMember goes direct (read-only).
 */
export function telegramApiFromBot(bot: Bot): TelegramApi {
  const queue = queueFor(bot);
  // The bot username is resolved once via getMe and cached: every group
  // message links to the Mini App through a t.me deep link built from it.
  let usernamePromise: Promise<string | null> | null = null;
  return {
    async getBotUsername(): Promise<string | null> {
      if (!usernamePromise) {
        usernamePromise = bot.api.getMe().then(
          (me) => me.username ?? null,
          () => null,
        );
      }
      return usernamePromise;
    },
    async getChatMember(chatId: number | string, userId: number): Promise<ChatMemberInfo | null> {
      const member = await bot.api.getChatMember(chatId, userId);
      const status = member.status as ChatMemberInfo['status'];
      return {
        status,
        isBot: member.user.is_bot,
        joinedAt: null, // Bot API ChatMember carries no join date
      };
    },
    async sendMessage(chatId: number, text: string, options?: SendMessageOptions) {
      return queue.enqueue(async () => {
        const msg = await bot.api.sendMessage(chatId, text, {
          reply_markup: options?.replyMarkup as never,
        });
        return { messageId: msg.message_id };
      });
    },
    async editMessageText(chatId: number, messageId: number, text: string, options?: SendMessageOptions) {
      await queue.enqueue(async () => {
        await bot.api.editMessageText(chatId, messageId, text, {
          reply_markup: options?.replyMarkup as never,
        });
      });
    },
    async refundStarPayment(userId: number, telegramPaymentChargeId: string): Promise<boolean> {
      return bot.api.refundStarPayment(userId, telegramPaymentChargeId);
    },
    async getChatTitle(chatId: number): Promise<string | null> {
      try {
        const chat = await bot.api.getChat(chatId);
        return 'title' in chat ? (chat.title as string) : null;
      } catch {
        return null;
      }
    },
    // Moderation / membership actions (new tools, Dec 2026). Writes go
    // through the central queue like sendMessage/editMessageText so Bot
    // API rate limits (~30 msg/s) and 429 back-off apply to them too.
    async deleteMessage(chatId: number, messageId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.deleteMessage(chatId, messageId);
      });
    },
    async restrictChatMember(
      chatId: number,
      userId: number,
      permissions: ChatPermissions,
      untilDate?: number,
    ): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.restrictChatMember(
          chatId,
          userId,
          permissions,
          untilDate !== undefined ? { until_date: untilDate } : undefined,
        );
      });
    },
    async banChatMember(chatId: number, userId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.banChatMember(chatId, userId);
      });
    },
    async unbanChatMember(chatId: number, userId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.unbanChatMember(chatId, userId);
      });
    },
    async approveChatJoinRequest(chatId: number, userId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.approveChatJoinRequest(chatId, userId);
      });
    },
    async declineChatJoinRequest(chatId: number, userId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.declineChatJoinRequest(chatId, userId);
      });
    },
    async pinChatMessage(chatId: number, messageId: number): Promise<void> {
      await queue.enqueue(async () => {
        await bot.api.pinChatMessage(chatId, messageId);
      });
    },
  };
}

// ---------------------------------------------------------------------------
// Throttled tool-message edits (max 1 per tool message per 30 s)
// ---------------------------------------------------------------------------

interface PendingEdit {
  timer: ReturnType<typeof setTimeout>;
  text: string;
  replyMarkup?: InlineKeyboardMarkup;
}

const lastEditAt = new Map<string, number>();
const pendingEdits = new Map<string, PendingEdit>();

export function scheduleToolMessageEdit(
  api: TelegramApi,
  chatId: number,
  messageId: number,
  text: string,
  replyMarkup?: InlineKeyboardMarkup,
): void {
  const key = `${chatId}:${messageId}`;
  const now = Date.now();
  const last = lastEditAt.get(key) ?? 0;
  const elapsed = now - last;
  if (elapsed >= 30_000) {
    lastEditAt.set(key, now);
    void api.editMessageText(chatId, messageId, text, { replyMarkup }).catch(() => {
      // Best effort — a deleted message must not break the worker.
    });
    return;
  }
  // Coalesce: keep only the latest text for this message.
  const existing = pendingEdits.get(key);
  if (existing) {
    existing.text = text;
    existing.replyMarkup = replyMarkup;
    return;
  }
  const timer = setTimeout(() => {
    pendingEdits.delete(key);
    lastEditAt.set(key, Date.now());
    void api
      .editMessageText(chatId, messageId, text, { replyMarkup })
      .catch(() => undefined);
  }, 30_000 - elapsed);
  pendingEdits.set(key, { timer, text, replyMarkup });
}

// ---------------------------------------------------------------------------
// Moderation (tools 1, 2, 7): mod-settings cache + in-memory state resets
// ---------------------------------------------------------------------------

/**
 * Per-group mod_settings cache (60 s TTL): the message handler runs on
 * every group message, so it must not hit SQLite each time. Stale for
 * at most a minute after an admin changes a setting — the plan's §6
 * explicitly allows this.
 */
const modSettingsCache = new Map<number, { settings: ModSettingsRow; fetchedAt: number }>();
const MOD_SETTINGS_CACHE_TTL_MS = 60_000;

function cachedModSettings(store: Store, groupId: number): ModSettingsRow {
  const cached = modSettingsCache.get(groupId);
  if (cached && Date.now() - cached.fetchedAt < MOD_SETTINGS_CACHE_TTL_MS) {
    return cached.settings;
  }
  const settings = store.getModSettings(groupId);
  modSettingsCache.set(groupId, { settings, fetchedAt: Date.now() });
  return settings;
}

/**
 * Test helper — clears the settings cache and all in-memory moderation
 * state (flood windows, join times, FAQ rate limits, pending
 * verifications) so bot tests start clean.
 */
export function clearModBotState(): void {
  modSettingsCache.clear();
  clearFloodWindows();
  clearMemberJoins();
  clearFaqRateLimits();
  clearPendingVerifications();
}

async function deleteMessageBestEffort(api: TelegramApi, chatId: number, messageId: number): Promise<void> {
  try {
    await api.deleteMessage(chatId, messageId);
  } catch {
    // The bot may lack delete rights; the warning/log still apply.
  }
}

// ---------------------------------------------------------------------------
// Tool message rendering
// ---------------------------------------------------------------------------

export type ToolKind = 'giveaway' | 'poll' | 'event';

/**
 * Mini App deep links.
 *
 * Telegram's Bot API allows `web_app` inline buttons ONLY in private
 * chats — in group messages they fail the whole send with
 * `BUTTON_TYPE_INVALID`. Every link the bot sends therefore uses a plain
 * `url` button to the bot's t.me Mini App link with a `?startapp=` deep
 * link (the client parses `start_param` and opens the right view).
 * `url` buttons work in private chats too, so one shape fits everywhere.
 */
export const MINI_APP_SHORT_NAME = 'admintools';

export function miniAppDeepLink(username: string, startParam: string): string {
  return `https://t.me/${username}/${MINI_APP_SHORT_NAME}?startapp=${encodeURIComponent(startParam)}`;
}

/** Plain t.me Mini App link (no deep link — opens the app's start view). */
export function miniAppLink(username: string): string {
  return `https://t.me/${username}/${MINI_APP_SHORT_NAME}`;
}

/**
 * Resolve the bot username once (cached in the adapter). Returns null
 * when the adapter cannot provide one — callers must then omit the link
 * instead of emitting a broken URL or a `web_app` button.
 */
async function resolveBotUsername(api: TelegramApi): Promise<string | null> {
  try {
    return (await api.getBotUsername?.()) ?? null;
  } catch {
    return null;
  }
}

/**
 * The 🔗 row for a tool deep link — omitted entirely when the username
 * is unknown, so the message still posts with its callback buttons.
 */
function toolLinkRow(
  username: string | null,
  kind: ToolKind,
  id: number,
): InlineKeyboardMarkup['inline_keyboard'][number] | null {
  if (!username) return null;
  return [{ text: '🔗', url: miniAppDeepLink(username, `${kind}_${id}`) }];
}

function giveawayKeyboard(botUsername: string | null, giveaway: GiveawayRow): InlineKeyboardMarkup {
  const rows: InlineKeyboardMarkup['inline_keyboard'] = [];
  if (giveaway.status === 'active') {
    rows.push([
      { text: '🎁', callback_data: `g:enter:${giveaway.id}` },
      { text: '↩️', callback_data: `g:withdraw:${giveaway.id}` },
    ]);
  }
  const link = toolLinkRow(botUsername, 'giveaway', giveaway.id);
  if (link) rows.push(link);
  return { inline_keyboard: rows };
}

function pollKeyboard(botUsername: string | null, poll: PollRow): InlineKeyboardMarkup {
  const rows: InlineKeyboardMarkup['inline_keyboard'] = [];
  if (!poll.closed && poll.kind === 'single') {
    for (let i = 0; i < poll.options.length; i++) {
      rows.push([{ text: poll.options[i], callback_data: `p:vote:${poll.id}:${i}` }]);
    }
  }
  const link = toolLinkRow(botUsername, 'poll', poll.id);
  if (link) rows.push(link);
  return { inline_keyboard: rows };
}

function eventKeyboard(botUsername: string | null, event: EventRow): InlineKeyboardMarkup {
  const rows: InlineKeyboardMarkup['inline_keyboard'] = [];
  if (!event.cancelled) {
    rows.push([
      { text: '✅', callback_data: `e:rsvp:${event.id}:coming` },
      { text: '❓', callback_data: `e:rsvp:${event.id}:maybe` },
      { text: '❌', callback_data: `e:rsvp:${event.id}:not_coming` },
    ]);
  }
  const link = toolLinkRow(botUsername, 'event', event.id);
  if (link) rows.push(link);
  return { inline_keyboard: rows };
}

/**
 * Render the group tool message for a giveaway / poll / event. The button
 * labels are emoji-only here because the message text itself (built from
 * i18n strings) carries the meaning; the Mini App holds the full UI.
 */
export async function renderToolMessage(
  store: Store,
  api: TelegramApi,
  kind: ToolKind,
  id: number,
  lang: LanguageCode,
): Promise<{ text: string; replyMarkup: InlineKeyboardMarkup } | null> {
  // One username lookup per render (cached in the adapter); the link row
  // is omitted entirely when it cannot be resolved.
  const botUsername = await resolveBotUsername(api);
  if (kind === 'giveaway') {
    const g = store.getGiveaway(id);
    if (!g) return null;
    const entries = store.listGiveawayEntries(id).filter((e) => e.status === 'valid');
    const lines = [
      `🎁 ${g.title}`,
      g.description,
      '',
      t(lang, 'giveaway.entries', { count: entries.length }),
      t(lang, 'giveaway.drawAt', { date: g.deadlineAt }),
      `${t(lang, 'giveaway.commitment')}: ${g.seedCommitment.slice(0, 16)}…`,
    ];
    if (g.status === 'drawn') {
      const winners = entries.filter((e) => e.prizeRole === 'winner');
      lines.push('', `${t(lang, 'giveaway.winner')}: ${winners.map((w) => w.firstName).join(', ')}`);
      lines.push(`${t(lang, 'giveaway.revealedSeed')}: ${g.seed}`);
    }
    if (g.status === 'cancelled' && g.cancelReason) {
      lines.push('', g.cancelReason);
    }
    return { text: lines.filter((l) => l !== '').join('\n'), replyMarkup: giveawayKeyboard(botUsername, g) };
  }
  if (kind === 'poll') {
    const p = store.getPoll(id);
    if (!p) return null;
    const { counts, totalVotes } = pollCounts(store, p);
    const lines = [`📊 ${p.question}`, ''];
    p.options.forEach((opt, i) => {
      const pct = totalVotes === 0 ? 0 : Math.round((counts[i] / totalVotes) * 100);
      const label =
        p.closed && p.kind === 'quiz' && p.correctOption === i ? `✅ ${opt}` : opt;
      lines.push(`${label} — ${pct}% (${counts[i]})`);
    });
    lines.push('', t(lang, 'poll.totalVotes', { count: totalVotes }));
    if (p.closed && p.kind === 'quiz' && p.correctOption !== null) {
      lines.push(t(lang, 'poll.quizClosedAnswer', { answer: p.options[p.correctOption] }));
      const board = quizLeaderboard(store, p) ?? [];
      if (board.length > 0) {
        lines.push('', t(lang, 'poll.leaderboard'));
        for (const entry of board.slice(0, 5)) {
          lines.push(`${entry.firstName}: ${entry.points}`);
        }
      }
    }
    return { text: lines.join('\n'), replyMarkup: pollKeyboard(botUsername, p) };
  }
  const e = store.getEvent(id);
  if (!e) return null;
  const counts = eventCounts(store, e.id);
  const lines = [
    `📅 ${e.title}`,
    e.description,
    '',
    `${t(lang, 'rsvp.coming')}: ${counts.coming} · ${t(lang, 'rsvp.maybe')}: ${counts.maybe} · ${t(lang, 'rsvp.waitlist')}: ${counts.waitlist}`,
    e.startsAt,
  ];
  if (e.cancelled) lines.push('', t(lang, 'rsvp.eventCancelled'));
  return { text: lines.filter((l) => l !== '').join('\n'), replyMarkup: eventKeyboard(botUsername, e) };
}

/**
 * Publish a tool message in the group and remember its message id.
 * Returns true when the message was actually posted; false when there
 * was nothing to render (or the send produced no message id). Throws
 * when Telegram rejects the send — callers report that to the admin
 * instead of swallowing it.
 */
export async function publishToolMessage(
  api: TelegramApi,
  store: Store,
  kind: ToolKind,
  id: number,
  group: GroupRow,
): Promise<boolean> {
  const rendered = await renderToolMessage(store, api, kind, id, group.defaultLanguage);
  if (!rendered) return false;
  const sent = await api.sendMessage(group.id, rendered.text, {
    replyMarkup: rendered.replyMarkup,
  });
  if (sent.messageId) {
    store.setToolMessage(kind, id, group.id, sent.messageId);
    return true;
  }
  return false;
}

/** Re-render a tool message and schedule a throttled edit. */
export async function refreshToolMessage(
  api: TelegramApi,
  store: Store,
  kind: ToolKind,
  id: number,
  group: GroupRow,
): Promise<void> {
  const target = store.getToolMessage(kind, id);
  if (!target) return;
  const rendered = await renderToolMessage(store, api, kind, id, group.defaultLanguage);
  if (!rendered) return;
  scheduleToolMessageEdit(api, target.chatId, target.messageId, rendered.text, rendered.replyMarkup);
}

// ---------------------------------------------------------------------------
// Bot
// ---------------------------------------------------------------------------

/**
 * (Re-)create the group row and post the welcome message with the
 * dashboard button. Shared by the "bot added" and "bot promoted to
 * admin" membership events.
 */
async function refreshGroupAndWelcome(
  api: TelegramApi,
  store: Store,
  chat: { id: number; title?: string },
  lang: LanguageCode,
): Promise<void> {
  const existing = store.getGroup(chat.id);
  const now = new Date().toISOString();
  const group: GroupRow = existing ?? {
    id: chat.id,
    title: chat.title ?? `Group ${chat.id}`,
    defaultLanguage: lang,
    timezone: 'UTC',
    plan: 'free',
    subscriptionEndsAt: null,
    trialEndsAt: null,
    status: 'active',
    createdAt: now,
  };
  group.status = 'active';
  if (chat.title) group.title = chat.title;
  store.upsertGroup(group);
  try {
    // Deep link (url button): a web_app button here would fail the whole
    // send in groups with BUTTON_TYPE_INVALID. Without a username the
    // message still posts — just without the dashboard button.
    const username = await resolveBotUsername(api);
    const replyMarkup =
      username !== null
        ? {
            inline_keyboard: [
              [
                {
                  text: '🛠 Admin Tools',
                  url: miniAppDeepLink(username, `group_${chat.id}`),
                },
              ],
            ],
          }
        : undefined;
    await api.sendMessage(chat.id, t(lang, 'bot.addedToGroup'), {
      replyMarkup,
    });
  } catch {
    // The bot may lack send rights; the group row is still created.
  }
}

export function createBot(token: string, store: Store): Bot {
  const bot = new Bot(token);
  const api = telegramApiFromBot(bot);

  /**
   * Dashboard button for /start. A `url` button to the t.me Mini App
   * link: in a group it carries `?startapp=group_<id>` so the app opens
   * on that group's dashboard; in a private chat it opens the app start
   * view (GroupPicker). Null when the username cannot be resolved —
   * the /start reply is then sent without a button.
   */
  const dashboardKeyboard = async (groupId?: number): Promise<InlineKeyboard | null> => {
    const username = await resolveBotUsername(api);
    if (!username) return null;
    const url =
      groupId !== undefined
        ? miniAppDeepLink(username, `group_${groupId}`)
        : miniAppLink(username);
    return new InlineKeyboard().url('🛠 Admin Tools', url);
  };

  bot.command('start', async (ctx) => {
    const lang = matchLanguageCode(ctx.from?.language_code) ?? 'en';
    if (ctx.from) {
      store.upsertUser({
        id: ctx.from.id,
        firstName: ctx.from.first_name,
        username: ctx.from.username ?? null,
        language: lang,
      });
    }
    // In a group the button must carry that group's id, or the Mini App
    // opens with no group and shows a blank screen.
    const isGroupChat = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
    const keyboard = await dashboardKeyboard(isGroupChat ? ctx.chat.id : undefined);
    if (keyboard) {
      await ctx.reply(t(lang, 'bot.welcome'), {
        reply_markup: keyboard,
      });
    } else {
      await ctx.reply(t(lang, 'bot.welcome'));
    }
  });

  bot.command('help', async (ctx) => {
    const lang = matchLanguageCode(ctx.from?.language_code) ?? 'en';
    await ctx.reply(t(lang, 'bot.help'));
  });

  bot.command('mydata', async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId) return;
    const lang = matchLanguageCode(ctx.from?.language_code) ?? 'en';
    const arg = ctx.match.trim().toLowerCase();
    if (arg === 'delete') {
      store.deleteUserData(userId);
      await ctx.reply(t(lang, 'bot.myDataEmpty'));
      return;
    }
    const summary = store.getUserDataSummary(userId);
    const total = summary.giveawayEntries + summary.pollVotes + summary.eventRsvps + summary.payments;
    if (total === 0) {
      await ctx.reply(t(lang, 'bot.myDataEmpty'));
      return;
    }
    const text = [
      `Giveaway entries: ${summary.giveawayEntries}`,
      `Poll votes: ${summary.pollVotes}`,
      `Event RSVPs: ${summary.eventRsvps}`,
      `Payments: ${summary.payments}`,
    ].join('\n');
    await ctx.reply(t(lang, 'bot.myData', { summary: text }));
  });

  bot.command('rules', async (ctx) => {
    const chat = ctx.chat;
    if (!chat) return;
    if (chat.type === 'group' || chat.type === 'supergroup') {
      const group = store.getGroup(chat.id);
      const lang = group?.defaultLanguage ?? matchLanguageCode(ctx.from?.language_code) ?? 'en';
      const rulesText = store.getModSettings(chat.id).rulesText;
      await ctx.reply(rulesText ? rulesText : t(lang, 'bot.noRules'));
      return;
    }
    const lang = matchLanguageCode(ctx.from?.language_code) ?? 'en';
    await ctx.reply(t(lang, 'bot.rulesPrivate'));
  });

  // Group membership events — the only group events the bot watches.
  bot.on('my_chat_member', async (ctx) => {
    const chat = ctx.myChatMember.chat;
    const oldStatus = ctx.myChatMember.old_chat_member.status;
    const newStatus = ctx.myChatMember.new_chat_member.status;
    const wasMember = oldStatus === 'member' || oldStatus === 'administrator';
    const isMember = newStatus === 'member' || newStatus === 'administrator';
    const chatInfo = {
      id: chat.id,
      title: 'title' in chat ? (chat.title as string) : undefined,
    };
    const lang = matchLanguageCode(ctx.from?.language_code) ?? 'en';
    if (!wasMember && isMember) {
      // Bot added to a group: create/refresh the group row + welcome.
      await refreshGroupAndWelcome(api, store, chatInfo, lang);
      return;
    }
    if (
      wasMember &&
      isMember &&
      oldStatus === 'member' &&
      newStatus === 'administrator'
    ) {
      // Promoted member -> admin: re-send the welcome so the dashboard
      // button shows up. Adding directly as admin is covered by the
      // branch above, so this never double-sends.
      await refreshGroupAndWelcome(api, store, chatInfo, lang);
      return;
    }
    if (wasMember && !isMember) {
      // Bot removed: mark the group, stop its jobs, schedule deletion
      // after the 30-day retention window.
      const group = store.getGroup(chat.id);
      if (group) {
        store.updateGroup(chat.id, { status: 'bot_removed' });
      }
      store.cancelJobsForGroup(chat.id);
      const runAt = new Date(
        Date.now() + REMOVED_GROUP_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      store.addJob({
        kind: 'subscription_expiry',
        targetId: chat.id,
        groupId: chat.id,
        runAt,
        meta: JSON.stringify({ cleanup: true }),
      });
    }
  });

  // Join requests (paid membership gate).
  //
  // Join requests only exist when the group admin enabled "Approve new
  // members" in the group's Telegram settings — without that, users join
  // directly and this handler never fires, so the membership gate cannot
  // be enforced for them. That is a Telegram limitation, not something
  // the bot can work around.
  //
  // The gate only applies while paid membership is enabled for the
  // group: with the feature off, join requests stay fully manual (the
  // admin reviews them in Telegram) and the bot auto-approves nobody.
  // A requester without an active membership gets a private DM with a
  // deep link to buy one — best effort, skipped silently when the user
  // never started the bot (Telegram 403).
  bot.on('chat_join_request', async (ctx) => {
    const request = ctx.chatJoinRequest;
    const groupId = request.chat.id;
    const userId = request.from.id;
    const settings = store.getModSettings(groupId);
    if (!settings.paidMembershipEnabled) return;
    const membership = store.getMembership(groupId, userId);
    const now = new Date();
    if (
      membership !== null &&
      membership.status === 'active' &&
      new Date(membership.expiresAt).getTime() > now.getTime()
    ) {
      await api.approveChatJoinRequest(groupId, userId).catch(() => undefined);
      return;
    }
    const lang = resolveUserLanguage(store, userId, request.from.language_code);
    const username = await resolveBotUsername(api);
    if (!username) return;
    const group = store.getGroup(groupId);
    const link = miniAppDeepLink(username, `membership_${groupId}`);
    try {
      await api.sendMessage(
        userId,
        t(lang, 'membership.joinRequest', {
          group: group?.title ?? String(groupId),
        }),
        {
          replyMarkup: {
            inline_keyboard: [
              [{ text: t(lang, 'membership.joinRequestButton'), url: link }],
            ],
          },
        },
      );
    } catch {
      // Best effort — the user never started the bot.
    }
  });

  // New-member join (tools 1 + 2): verify + welcome.
  //
  // A fresh join is new status `member` from `left`/`kicked`. Admins
  // join as `administrator`, so the status check is also the "not an
  // admin" check the plan requires. Invite recording is NOT done here
  // (another agent owns invites — `from` is the status changer, not
  // the inviter, and only `invite_link.creator` counts).
  bot.on('chat_member', async (ctx) => {
    const update = ctx.chatMember;
    const chat = update.chat;
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;
    const joined = update.new_chat_member;
    if (joined.status !== 'member') return;
    const oldStatus = update.old_chat_member.status;
    if (oldStatus !== 'left' && oldStatus !== 'kicked') return;
    const user = joined.user;
    if (user.is_bot) return;

    const groupId = chat.id;
    const settings = store.getModSettings(groupId);
    // Grace-period tracking for the new-member link restriction.
    recordMemberJoin(groupId, user.id);
    if (!settings.verifyNewMembers && !settings.welcomeEnabled) return;

    const group = store.getGroup(groupId);
    const lang = group?.defaultLanguage ?? matchLanguageCode(ctx.from?.language_code) ?? 'en';
    const username = await resolveBotUsername(api);
    // `url` button to the verify view — NEVER a `web_app` button in a
    // group message. Omitted entirely when the username is unknown.
    const verifyButton =
      username !== null
        ? {
            inline_keyboard: [
              [{ text: '✅', url: miniAppDeepLink(username, `verify_${groupId}`) }],
            ],
          }
        : undefined;

    if (settings.verifyNewMembers) {
      try {
        await api.restrictChatMember(groupId, user.id, MUTED_PERMISSIONS);
      } catch {
        // Restriction failed (e.g. the bot is not an admin yet) — the
        // member is still recorded as pending so verify can lift it
        // if the restriction lands later; the message still goes out.
      }
      addPendingVerification(groupId, user.id);
      store.addModLog({
        groupId,
        actorUserId: 0,
        action: 'member_restricted_verify',
        targetUserId: user.id,
        detail: '',
      });
      try {
        await api.sendMessage(groupId, t(lang, 'bot.verifyNewMember'), {
          replyMarkup: verifyButton,
        });
      } catch {
        // Best effort — a failed send must not break the join flow.
      }
    }

    if (settings.welcomeEnabled) {
      const parts = [settings.welcomeText, settings.rulesText].filter((p) => p !== '');
      if (parts.length === 0) return;
      try {
        await api.sendMessage(groupId, parts.join('\n\n'), {
          // The verify deep link rides along only when verification
          // is actually on; otherwise the welcome is plain text.
          replyMarkup: settings.verifyNewMembers ? verifyButton : undefined,
        });
      } catch {
        // Best effort.
      }
    }
  });

  // Tool-message callbacks — same service functions as the API.
  bot.on('callback_query:data', async (ctx) => {
    const data = ctx.callbackQuery.data;
    const user = ctx.from;
    if (!user) return;
    const parts = data.split(':');
    const kind = parts[0];
    try {
      if (kind === 'g') {
        const giveawayId = Number(parts[2]);
        const giveaway = store.getGiveaway(giveawayId);
        if (!giveaway) {
          await ctx.answerCallbackQuery({ text: 'Not found.' });
          return;
        }
        if (parts[1] === 'enter') {
          await enterGiveaway(store, api, giveaway, {
            id: user.id,
            firstName: user.first_name,
            username: user.username ?? null,
          });
          await ctx.answerCallbackQuery({ text: 'You are in!' });
        } else if (parts[1] === 'withdraw') {
          withdrawGiveaway(store, giveaway, user.id);
          await ctx.answerCallbackQuery({ text: 'Withdrawn.' });
        } else {
          return;
        }
        const group = store.getGroup(giveaway.groupId);
        if (group) await refreshToolMessage(api, store, 'giveaway', giveaway.id, group);
        return;
      }
      if (kind === 'p') {
        const pollId = Number(parts[2]);
        const choice = Number(parts[3]);
        const poll = store.getPoll(pollId);
        if (!poll) {
          await ctx.answerCallbackQuery({ text: 'Not found.' });
          return;
        }
        votePoll(store, poll, { id: user.id, firstName: user.first_name }, [choice], 0);
        await ctx.answerCallbackQuery({ text: 'Vote saved.' });
        const group = store.getGroup(poll.groupId);
        if (group) await refreshToolMessage(api, store, 'poll', poll.id, group);
        return;
      }
      if (kind === 'e') {
        const eventId = Number(parts[2]);
        const status = parts[3] as 'coming' | 'maybe' | 'not_coming';
        const event = store.getEvent(eventId);
        if (!event) {
          await ctx.answerCallbackQuery({ text: 'Not found.' });
          return;
        }
        const result = setRsvp(store, event, {
          id: user.id,
          firstName: user.first_name,
          username: user.username ?? null,
        }, status);
        if (result.promotedUserId !== null) {
          const lang = matchLanguageCode(user.language_code) ?? 'en';
          void api
            .sendMessage(result.promotedUserId, t(lang, 'rsvp.promoted'))
            .catch(() => undefined);
        }
        await ctx.answerCallbackQuery({
          text: result.status === 'waitlist' ? 'You joined the waitlist.' : 'Saved.',
        });
        const group = store.getGroup(event.groupId);
        if (group) await refreshToolMessage(api, store, 'event', event.id, group);
        return;
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : 'generic';
      await ctx.answerCallbackQuery({ text: code, show_alert: true }).catch(() => undefined);
    }
  });

  // Stars: answer the pre-checkout query within 10 s. Only approve
  // invoices we created and that are still issued. Both payload shapes
  // are accepted — `sub:` (Pro subscription) and `memb:` (paid
  // membership); without the `memb:` branch here, a membership invoice
  // would be rejected at checkout before successful_payment ever fires.
  bot.on('pre_checkout_query', async (ctx) => {
    const payload = ctx.preCheckoutQuery.invoice_payload;
    const match = /^(?:sub|memb):(-?\d+):(?:\d+:)?[0-9a-f-]{36}$/.exec(payload);
    const payment = match ? store.getPaymentByPayload(payload) : null;
    const ok = payment !== null && payment.status === 'issued';
    await ctx.answerPreCheckoutQuery(ok, {
      error_message: ok ? undefined : 'This invoice is not valid.',
    });
  });

  // Stars: payment succeeded — activate Pro idempotently by charge id,
  // or activate a paid membership when the payload starts with `memb:`.
  bot.on('message:successful_payment', async (ctx) => {
    const payment = ctx.message.successful_payment;
    const payerId = ctx.from?.id;
    if (!payerId) return;
    if (payment.invoice_payload.startsWith('memb:')) {
      // activateMembership is idempotent on the charge id and sends the
      // receipt itself; a failure here has nothing to retry from.
      await activateMembership(
        store,
        api,
        payment.telegram_payment_charge_id,
        payment.invoice_payload,
      ).catch(() => undefined);
      return;
    }
    const match = /^sub:(-?\d+):[0-9a-f-]{36}$/.exec(payment.invoice_payload);
    if (!match) return;
    const groupId = Number(match[1]);
    const result = activateSubscription(
      store,
      groupId,
      payerId,
      payment.telegram_payment_charge_id,
      payment.invoice_payload,
    );
    if (result.activated) {
      const group = store.getGroup(groupId);
      const lang = group?.defaultLanguage ?? 'en';
      const until = group?.subscriptionEndsAt ?? '';
      await ctx
        .reply(
          `${t(lang, 'subscription.activeUntil', { date: until })} — ${payment.total_amount} ⭐`,
        )
        .catch(() => undefined);
    }
  });

  // Group text moderation + FAQ + counting (tools 1, 3, 7).
  //
  // Privacy exception (CONTRACT.md): ONE `bot.on('message')` handler,
  // scoped to groups where anti-spam or analytics is enabled. Text is
  // processed IN MEMORY ONLY for moderation/FAQ matching and NEVER
  // stored; only aggregate per-user per-day counts are persisted.
  // Order: (1) lockdown → (2) flood → (3) new-member link →
  // (4) banned word → (5) FAQ reply → (6) count the message.
  bot.on('message', async (ctx) => {
    const msg = ctx.message;
    if (!msg || typeof msg.text !== 'string') return; // service messages, media, payments
    const chat = msg.chat;
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;
    const user = msg.from;
    if (!user || user.is_bot) return;
    // Commands are handled by bot.command above; never moderate them.
    if (msg.entities?.some((e) => e.type === 'bot_command' && e.offset === 0)) return;

    const groupId = chat.id;
    const group = store.getGroup(groupId);
    if (!group) return;
    const settings = cachedModSettings(store, groupId);
    // Analytics counts as "enabled" when the group's plan unlocks it
    // (there is no separate analytics toggle in mod_settings).
    if (!settings.antiSpamEnabled && !planCaps(group).analytics) return;
    // Admins are never moderated.
    if (await isGroupAdmin(api, groupId, user.id)) return;

    const text = msg.text;
    const messageId = msg.message_id;
    const now = new Date();

    const warn = async (reason: string): Promise<void> => {
      const outcome = await recordWarningAndEscalate(
        store,
        api,
        settings,
        groupId,
        user.id,
        reason,
      );
      if (outcome.actionApplied !== null) {
        const lang = group.defaultLanguage;
        try {
          await api.sendMessage(
            groupId,
            t(lang, 'bot.moderationAction', { action: outcome.actionApplied }),
          );
        } catch {
          // Best effort — the action itself already applied.
        }
      }
    };

    // (1) Lockdown: delete non-admin messages, log, no warning.
    if (settings.lockdown) {
      await deleteMessageBestEffort(api, groupId, messageId);
      store.addModLog({
        groupId,
        actorUserId: 0,
        action: 'message_deleted_lockdown',
        targetUserId: user.id,
        detail: '',
      });
      return;
    }

    if (settings.antiSpamEnabled) {
      // (2) Flood: in-memory sliding window per (group, user).
      if (isFlood(settings, groupId, user.id)) {
        await deleteMessageBestEffort(api, groupId, messageId);
        await warn('flood');
        return;
      }
      // (3) New member inside the grace period posting a link/forward.
      if (
        settings.restrictLinksNewMembers &&
        isWithinGracePeriod(settings, groupId, user.id) &&
        hasLinkOrForward(msg)
      ) {
        await deleteMessageBestEffort(api, groupId, messageId);
        await warn('new_member_link');
        return;
      }
      // (4) Banned word (case-insensitive substring).
      if (settings.bannedWords.length > 0) {
        const banned = findBannedWord(text, settings.bannedWords);
        if (banned !== null) {
          await deleteMessageBestEffort(api, groupId, messageId);
          await warn('banned_word');
          return;
        }
      }
    }

    // (5) FAQ: at most one auto-reply per group per 30 s (in memory).
    if (settings.faqEnabled) {
      const rule = matchFaq(text, store.listFaqRules(groupId));
      if (rule !== null && canSendFaqReply(groupId)) {
        try {
          await api.sendMessage(groupId, rule.reply);
        } catch {
          // Best effort.
        }
      }
    }

    // (6) Count the message for analytics (aggregate only).
    store.incrementMessageCount(
      groupId,
      user.id,
      now.toISOString().slice(0, 10),
      now.getUTCHours(),
    );
  });

  return bot;
}
