/**
 * Pure business logic for giveaways, polls, events and subscriptions.
 *
 * Every function here takes the `Store` and an injectable `TelegramApi` —
 * service logic NEVER calls the Telegram network directly, so tests use a
 * fake and production uses the grammY adapter from bot.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_LANGUAGE, isSupportedLanguage, type LanguageCode } from '../../src/shared/languages.js';
import {
  EXPIRY_REMINDER_DAYS,
  PLAN_CAPS,
  PRO_PRICE_STARS,
  TRIAL_DAYS,
  WINNER_CLAIM_HOURS,
  type PlanCaps,
} from '../../src/shared/pricing.js';
import { quizPoints } from '../../src/shared/scoring.js';
import type {
  CreateEventRequest,
  CreateGiveawayRequest,
  CreatePollRequest,
  EventRow,
  GiveawayRow,
  GroupRow,
  Plan,
  PollRow,
  RsvpChoice,
  SubscriptionResponse,
} from '../../src/shared/types.js';
import { drawWinners, generateSeed, participantListHash, seedCommitment } from './draw.js';
import type { Store } from './store.js';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function invalidInput(message = 'invalid_input'): ApiError {
  return new ApiError(message, 400);
}

export function notFound(): ApiError {
  return new ApiError('not_found', 404);
}

/** Thrown when a draw cannot run because membership data is incomplete. */
export class IncompleteMembershipError extends Error {
  constructor(message = 'membership check failed') {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Telegram API (injectable — fake in tests, grammY adapter in production)
// ---------------------------------------------------------------------------

export type ChatMemberStatus =
  | 'member'
  | 'administrator'
  | 'creator'
  | 'left'
  | 'kicked'
  | 'restricted';

export interface ChatMemberInfo {
  status: ChatMemberStatus;
  isBot: boolean;
  /** Unix join date when Telegram provides one; null otherwise. */
  joinedAt: number | null;
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  /**
   * Plain URL button. NOTE: `web_app` buttons are intentionally NOT part
   * of this type — Telegram rejects them in group messages
   * (`BUTTON_TYPE_INVALID`), so every link the bot sends must be a `url`
   * button (a t.me Mini App deep link) instead.
   */
  url?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export interface SendMessageOptions {
  replyMarkup?: InlineKeyboardMarkup;
  parseMode?: 'HTML' | 'Markdown';
}

/** Chat permissions for restrictChatMember (subset of Bot API ChatPermissions). */
export interface ChatPermissions {
  can_send_messages?: boolean;
  can_send_media_messages?: boolean;
  can_send_other_messages?: boolean;
  can_add_web_page_previews?: boolean;
}

export interface TelegramApi {
  getChatMember(
    chatId: number | string,
    userId: number,
  ): Promise<ChatMemberInfo | null>;
  sendMessage(
    chatId: number,
    text: string,
    options?: SendMessageOptions,
  ): Promise<{ messageId: number }>;
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    options?: SendMessageOptions,
  ): Promise<void>;
  refundStarPayment(userId: number, telegramPaymentChargeId: string): Promise<boolean>;
  /**
   * The bot's own username (without @), e.g. "grouptoolkitbot". Used to
   * build t.me Mini App deep links. Optional: callers must cope with
   * null (omit the link) when the adapter cannot provide it.
   */
  getBotUsername?(): Promise<string | null>;
  getChatTitle?(chatId: number): Promise<string | null>;
  // -- moderation / membership (new tools, Dec 2026) -------------------------
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  /**
   * Restrict a member (e.g. mute: all permissions false). untilDate is a
   * Unix timestamp; omit for a restriction without an expiry.
   */
  restrictChatMember(
    chatId: number,
    userId: number,
    permissions: ChatPermissions,
    untilDate?: number,
  ): Promise<void>;
  banChatMember(chatId: number, userId: number): Promise<void>;
  unbanChatMember(chatId: number, userId: number): Promise<void>;
  approveChatJoinRequest(chatId: number, userId: number): Promise<void>;
  declineChatJoinRequest(chatId: number, userId: number): Promise<void>;
  /** Pin a message in a chat (scheduled announcements). */
  pinChatMessage(chatId: number, messageId: number): Promise<void>;
}

/** No-op API used when no bot token is configured (bot features disabled). */
export const NullTelegramApi: TelegramApi = {
  async getChatMember(): Promise<null> {
    return null;
  },
  async sendMessage(): Promise<{ messageId: number }> {
    return { messageId: 0 };
  },
  async editMessageText(): Promise<void> {
    // no-op
  },
  async refundStarPayment(): Promise<boolean> {
    throw new Error('Stars unavailable: no bot token configured');
  },
  async getBotUsername(): Promise<null> {
    return null;
  },
  async getChatTitle(): Promise<null> {
    return null;
  },
  async deleteMessage(): Promise<void> {
    // no-op
  },
  async restrictChatMember(): Promise<void> {
    // no-op
  },
  async banChatMember(): Promise<void> {
    // no-op
  },
  async unbanChatMember(): Promise<void> {
    // no-op
  },
  async approveChatJoinRequest(): Promise<void> {
    // no-op
  },
  async declineChatJoinRequest(): Promise<void> {
    // no-op
  },
  async pinChatMessage(): Promise<void> {
    // no-op
  },
};

// ---------------------------------------------------------------------------
// Membership / admin checks (live getChatMember, 10-min in-memory cache)
// ---------------------------------------------------------------------------

const ADMIN_CACHE_TTL_MS = 10 * 60 * 1000;
const adminCache = new Map<string, { value: boolean; expiresAt: number }>();

export function clearAdminCache(): void {
  adminCache.clear();
}

export function isAdminStatus(status: ChatMemberStatus): boolean {
  return status === 'administrator' || status === 'creator';
}

export function isMemberStatus(status: ChatMemberStatus): boolean {
  return (
    status === 'member' ||
    status === 'administrator' ||
    status === 'creator' ||
    status === 'restricted'
  );
}

export async function isGroupAdmin(
  api: TelegramApi,
  groupId: number,
  userId: number,
): Promise<boolean> {
  const key = `${groupId}:${userId}`;
  const cached = adminCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  let value = false;
  try {
    const member = await api.getChatMember(groupId, userId);
    value = member !== null && isAdminStatus(member.status);
  } catch {
    value = false;
  }
  adminCache.set(key, { value, expiresAt: Date.now() + ADMIN_CACHE_TTL_MS });
  return value;
}

export async function isGroupMember(
  api: TelegramApi,
  groupId: number,
  userId: number,
): Promise<boolean | null> {
  try {
    const member = await api.getChatMember(groupId, userId);
    if (member === null) return null;
    return isMemberStatus(member.status);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Plans & subscriptions
// ---------------------------------------------------------------------------

export function effectivePlan(group: GroupRow, now: Date = new Date()): Plan {
  const nowIso = now.toISOString();
  if (
    group.plan === 'pro' &&
    group.subscriptionEndsAt !== null &&
    group.subscriptionEndsAt > nowIso
  ) {
    return 'pro';
  }
  if (group.trialEndsAt !== null && group.trialEndsAt > nowIso) return 'pro';
  return 'free';
}

export function isOnTrial(group: GroupRow, now: Date = new Date()): boolean {
  return group.trialEndsAt !== null && group.trialEndsAt > now.toISOString();
}

export function planCaps(group: GroupRow, now: Date = new Date()): PlanCaps {
  return PLAN_CAPS[effectivePlan(group, now)];
}

export function subscriptionResponse(
  store: Store,
  group: GroupRow,
  now: Date = new Date(),
): SubscriptionResponse {
  // Newest first (see store.listPaymentsByGroup) — the first confirmed
  // payment is the one a refund most likely targets.
  const latestConfirmed = store
    .listPaymentsByGroup(group.id)
    .find((p) => p.status === 'confirmed');
  return {
    plan: effectivePlan(group, now),
    onTrial: isOnTrial(group, now),
    subscriptionEndsAt: group.subscriptionEndsAt,
    trialEndsAt: group.trialEndsAt,
    priceStars: PRO_PRICE_STARS,
    lastChargeId: latestConfirmed?.chargeId ?? null,
  };
}

export function startTrial(store: Store, group: GroupRow, now: Date = new Date()): GroupRow {
  if (group.trialEndsAt !== null) {
    throw new ApiError('invalid_input', 409);
  }
  const trialEndsAt = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  store.updateGroup(group.id, { trialEndsAt });
  const updated = store.getGroup(group.id);
  if (!updated) throw notFound();
  return updated;
}

/**
 * Activate (or extend) a group's Pro subscription for 30 days.
 * Idempotent on `chargeId`: a duplicate charge id never double-activates.
 * Returns `{ activated, paymentId }` — activated=false when the charge was
 * already confirmed.
 */
export function activateSubscription(
  store: Store,
  groupId: number,
  payerUserId: number,
  chargeId: string,
  payload: string,
  now: Date = new Date(),
): { activated: boolean; paymentId: number | null } {
  const existing = store.getPaymentByChargeId(chargeId);
  if (existing && existing.status === 'confirmed') {
    return { activated: false, paymentId: existing.id };
  }
  const group = store.getGroup(groupId);
  if (!group) throw notFound();

  const periodStart = now;
  const currentEnd =
    group.subscriptionEndsAt !== null ? new Date(group.subscriptionEndsAt) : null;
  const base = currentEnd && currentEnd > periodStart ? currentEnd : periodStart;
  const periodEnd = new Date(base.getTime() + 30 * 24 * 60 * 60 * 1000);

  let paymentId: number;
  if (existing) {
    // Issued invoice paid (possibly a redelivery of the same webhook).
    store.updatePayment(existing.id, {
      status: 'confirmed',
      chargeId,
      periodStartAt: periodStart.toISOString(),
      periodEndAt: periodEnd.toISOString(),
    });
    paymentId = existing.id;
  } else {
    paymentId = store.addPayment({
      groupId,
      payerUserId,
      amountStars: PRO_PRICE_STARS,
      chargeId,
      periodStartAt: periodStart.toISOString(),
      periodEndAt: periodEnd.toISOString(),
      status: 'confirmed',
      payload,
    });
  }

  store.updateGroup(groupId, {
    plan: 'pro',
    subscriptionEndsAt: periodEnd.toISOString(),
  });
  // Reminder 3 days before expiry.
  const reminderAt = new Date(
    periodEnd.getTime() - EXPIRY_REMINDER_DAYS * 24 * 60 * 60 * 1000,
  );
  if (reminderAt > now) {
    store.addJob({
      kind: 'subscription_expiry',
      targetId: groupId,
      groupId,
      runAt: reminderAt.toISOString(),
    });
  }
  return { activated: true, paymentId };
}

export async function refundSubscription(
  store: Store,
  api: TelegramApi,
  group: GroupRow,
  chargeId: string,
): Promise<GroupRow> {
  const payment = store.getPaymentByChargeId(chargeId);
  if (!payment || payment.groupId !== group.id) throw notFound();
  if (payment.status === 'refunded') {
    const current = store.getGroup(group.id);
    if (!current) throw notFound();
    return current;
  }
  const ok = await api.refundStarPayment(payment.payerUserId, chargeId);
  if (!ok) throw new ApiError('payment_failed', 502);
  store.updatePayment(payment.id, { status: 'refunded' });
  store.updateGroup(group.id, { plan: 'free', subscriptionEndsAt: null });
  const updated = store.getGroup(group.id);
  if (!updated) throw notFound();
  return updated;
}

// ---------------------------------------------------------------------------
// Input validation (same limits as the client forms)
// ---------------------------------------------------------------------------

const CHANNEL_USERNAME_RE = /^[A-Za-z0-9_]{1,32}$/;

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface ParsedGiveawayInput {
  title: string;
  description: string;
  winnerCount: number;
  reserveCount: number;
  deadlineAt: Date;
  requiredChannels: string[];
  minMembershipDays: number;
  excludeRecentWinners: boolean;
}

export function parseGiveawayInput(body: unknown, now: Date = new Date()): ParsedGiveawayInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const title = asString(b.title)?.trim();
  if (!title || title.length > 128) throw invalidInput();
  const description = asString(b.description)?.trim() ?? '';
  if (description.length > 512) throw invalidInput();
  const winnerCount = asInt(b.winnerCount);
  if (winnerCount === null || winnerCount < 1 || winnerCount > 20) throw invalidInput();
  const reserveCount = b.reserveCount === undefined ? 0 : asInt(b.reserveCount);
  if (reserveCount === null || reserveCount < 0 || reserveCount > 5) throw invalidInput();
  const deadlineAt = parseIsoDate(b.deadlineAt);
  if (!deadlineAt) throw invalidInput();
  const diffMs = deadlineAt.getTime() - now.getTime();
  if (diffMs < 10 * 60 * 1000 || diffMs > 30 * 24 * 60 * 60 * 1000) throw invalidInput();
  const rawChannels = b.requiredChannels ?? [];
  if (!Array.isArray(rawChannels) || rawChannels.length > 3) throw invalidInput();
  const requiredChannels: string[] = [];
  for (const c of rawChannels) {
    if (typeof c !== 'string' || !CHANNEL_USERNAME_RE.test(c.trim())) throw invalidInput();
    requiredChannels.push(c.trim());
  }
  const minMembershipDays = b.minMembershipDays === undefined ? 0 : asInt(b.minMembershipDays);
  if (minMembershipDays === null || minMembershipDays < 0 || minMembershipDays > 3650) {
    throw invalidInput();
  }
  const excludeRecentWinners = b.excludeRecentWinners === true;
  return {
    title,
    description,
    winnerCount,
    reserveCount,
    deadlineAt,
    requiredChannels,
    minMembershipDays,
    excludeRecentWinners,
  };
}

export interface ParsedPollInput {
  kind: 'single' | 'multiple' | 'quiz';
  question: string;
  options: string[];
  maxChoices: number;
  correctOption: number | null;
  explanation: string;
  anonymous: boolean;
  deadlineAt: Date;
}

export function parsePollInput(body: unknown, now: Date = new Date()): ParsedPollInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const kind = b.kind;
  if (kind !== 'single' && kind !== 'multiple' && kind !== 'quiz') throw invalidInput();
  const question = asString(b.question)?.trim();
  if (!question || question.length > 300) throw invalidInput();
  const rawOptions = b.options;
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 10) {
    throw invalidInput();
  }
  const options: string[] = [];
  for (const o of rawOptions) {
    if (typeof o !== 'string') throw invalidInput();
    const trimmed = o.trim();
    if (!trimmed || trimmed.length > 100) throw invalidInput();
    options.push(trimmed);
  }
  const maxChoices = kind === 'single' || kind === 'quiz' ? 1 : (asInt(b.maxChoices) ?? options.length);
  if (maxChoices < 1 || maxChoices > 10 || maxChoices > options.length) throw invalidInput();
  if ((kind === 'single' || kind === 'quiz') && b.maxChoices !== undefined && asInt(b.maxChoices) !== 1) {
    throw invalidInput();
  }
  let correctOption: number | null = null;
  if (kind === 'quiz') {
    const c = asInt(b.correctOption);
    if (c === null || c < 0 || c >= options.length) throw invalidInput();
    correctOption = c;
  } else if (b.correctOption !== undefined && b.correctOption !== null) {
    throw invalidInput();
  }
  const explanation = asString(b.explanation)?.trim() ?? '';
  if (explanation.length > 512) throw invalidInput();
  const anonymous = b.anonymous === true;
  const deadlineAt = parseIsoDate(b.deadlineAt);
  if (!deadlineAt) throw invalidInput();
  const diffMs = deadlineAt.getTime() - now.getTime();
  if (diffMs <= 0 || diffMs > 30 * 24 * 60 * 60 * 1000) throw invalidInput();
  return { kind, question, options, maxChoices, correctOption, explanation, anonymous, deadlineAt };
}

export interface ParsedEventInput {
  title: string;
  description: string;
  startsAt: Date;
  location: string;
  link: string;
  capacity: number;
}

export function parseEventInput(body: unknown, now: Date = new Date()): ParsedEventInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const title = asString(b.title)?.trim();
  if (!title || title.length > 128) throw invalidInput();
  const description = asString(b.description)?.trim() ?? '';
  if (description.length > 512) throw invalidInput();
  const startsAt = parseIsoDate(b.startsAt);
  if (!startsAt || startsAt.getTime() <= now.getTime()) throw invalidInput();
  const location = asString(b.location)?.trim() ?? '';
  if (location.length > 256) throw invalidInput();
  const link = asString(b.link)?.trim() ?? '';
  if (link.length > 512) throw invalidInput();
  const capacity = b.capacity === undefined ? 0 : asInt(b.capacity);
  if (capacity === null || capacity < 0 || capacity > 100_000) throw invalidInput();
  return { title, description, startsAt, location, link, capacity };
}

export function parseLanguage(body: unknown): LanguageCode {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const lang = (body as Record<string, unknown>).language;
  if (typeof lang !== 'string' || !isSupportedLanguage(lang)) throw invalidInput();
  return lang;
}

export function publicToken(): string {
  return randomBytes(16).toString('hex');
}

export function subscriptionPayload(groupId: number): string {
  return `sub:${groupId}:${randomUUID()}`;
}

// ---------------------------------------------------------------------------
// Giveaways
// ---------------------------------------------------------------------------

export function createGiveaway(
  store: Store,
  group: GroupRow,
  createdBy: number,
  input: ParsedGiveawayInput,
  now: Date = new Date(),
): GiveawayRow {
  const caps = planCaps(group, now);
  if (input.minMembershipDays > 0 && !caps.seniorityCondition) throw invalidInput();
  if (input.excludeRecentWinners && !caps.excludeRecentWinners) throw invalidInput();
  const active = store.getActiveToolsCount(group.id);
  if (active.giveaways >= caps.maxActiveGiveaways) {
    throw new ApiError('generic', 403);
  }
  const seed = generateSeed();
  const id = store.createGiveaway({
    groupId: group.id,
    title: input.title,
    description: input.description,
    winnerCount: input.winnerCount,
    reserveCount: input.reserveCount,
    deadlineAt: input.deadlineAt.toISOString(),
    requiredChannels: input.requiredChannels,
    minMembershipDays: input.minMembershipDays,
    excludeRecentWinners: input.excludeRecentWinners,
    seedCommitment: seedCommitment(seed),
    seed,
    status: 'active',
    winnerIds: [],
    reserveIds: [],
    drawnAt: null,
    listHash: null,
    publicToken: publicToken(),
    cancelReason: null,
    createdBy,
    createdAt: now.toISOString(),
  });
  store.addJob({
    kind: 'giveaway_draw',
    targetId: id,
    groupId: group.id,
    runAt: input.deadlineAt.toISOString(),
  });
  const row = store.getGiveaway(id);
  if (!row) throw new Error('giveaway just created but not found');
  return row;
}

export interface EnterResult {
  entry: { giveawayId: number; userId: number; firstName: string };
  alreadyEntered: boolean;
}

async function checkChannelMembership(
  api: TelegramApi,
  channels: string[],
  userId: number,
): Promise<string | null> {
  for (const channel of channels) {
    let member: ChatMemberInfo | null;
    try {
      member = await api.getChatMember(`@${channel}`, userId);
    } catch {
      throw new IncompleteMembershipError(`channel @${channel} check failed`);
    }
    if (member === null || !isMemberStatus(member.status)) return channel;
  }
  return null;
}

/**
 * Check one entry's eligibility at draw time (group + channels + bot).
 * Retries transient Telegram failures up to 3 times; throws
 * IncompleteMembershipError when membership still cannot be verified —
 * the draw must NEVER run with incomplete data.
 */
export async function checkEntryEligibility(
  api: TelegramApi,
  giveaway: GiveawayRow,
  userId: number,
  opts: { retries?: number; retryDelayMs?: number } = {},
): Promise<{ eligible: boolean; reason?: string }> {
  const retries = opts.retries ?? 3;
  const retryDelayMs = opts.retryDelayMs ?? 200;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const member = await api.getChatMember(giveaway.groupId, userId);
      if (member === null) return { eligible: false, reason: 'left_group' };
      if (member.isBot) return { eligible: false, reason: 'is_bot' };
      if (!isMemberStatus(member.status)) return { eligible: false, reason: 'left_group' };
      if (giveaway.minMembershipDays > 0 && member.joinedAt !== null) {
        const ageDays =
          (Date.now() / 1000 - member.joinedAt) / 86_400;
        if (ageDays < giveaway.minMembershipDays) {
          return { eligible: false, reason: 'too_new' };
        }
      }
      const missingChannel = await checkChannelMembership(api, giveaway.requiredChannels, userId);
      if (missingChannel) return { eligible: false, reason: 'not_channel_member' };
      return { eligible: true };
    } catch (err) {
      lastError = err;
      if (attempt < retries - 1) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
    }
  }
  throw new IncompleteMembershipError(
    `membership check failed after ${retries} attempts: ${String(lastError)}`,
  );
}

export async function enterGiveaway(
  store: Store,
  api: TelegramApi,
  giveaway: GiveawayRow,
  user: { id: number; firstName: string; username?: string | null },
  now: Date = new Date(),
): Promise<void> {
  if (giveaway.status !== 'active') throw new ApiError('giveaway_closed', 400);
  const existing = store.getGiveawayEntry(giveaway.id, user.id);
  if (existing && existing.status === 'valid') throw new ApiError('already_entered', 409);
  const group = store.getGroup(giveaway.groupId);
  if (!group) throw notFound();

  const member = await isGroupMember(api, giveaway.groupId, user.id);
  if (member === false || member === null) throw new ApiError('not_member', 403);
  // Bots cannot enter: check the group membership record.
  let memberInfo: ChatMemberInfo | null = null;
  try {
    memberInfo = await api.getChatMember(giveaway.groupId, user.id);
  } catch {
    memberInfo = null;
  }
  if (memberInfo !== null && memberInfo.isBot) throw new ApiError('not_member', 403);
  if (memberInfo !== null && giveaway.minMembershipDays > 0 && memberInfo.joinedAt !== null) {
    const ageDays = (Date.now() / 1000 - memberInfo.joinedAt) / 86_400;
    if (ageDays < giveaway.minMembershipDays) throw new ApiError('not_member', 403);
  }
  const missingChannel = await checkChannelMembership(api, giveaway.requiredChannels, user.id);
  if (missingChannel) throw new ApiError('not_member', 403);
  if (giveaway.excludeRecentWinners) {
    const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const recent = store.getRecentWinnerIds(giveaway.groupId, since);
    if (recent.includes(user.id)) throw new ApiError('not_member', 403);
  }
  const caps = planCaps(group, now);
  const validCount = store
    .listGiveawayEntries(giveaway.id)
    .filter((e) => e.status === 'valid').length;
  if (validCount >= caps.maxGiveawayParticipants) {
    throw new ApiError('event_full', 403);
  }
  if (existing) {
    // Re-enter after a previous withdrawal.
    store.updateGiveawayEntry(giveaway.id, user.id, { status: 'valid', ineligibleReason: null });
  } else {
    store.addGiveawayEntry({
      giveawayId: giveaway.id,
      userId: user.id,
      firstName: user.firstName,
      username: user.username ?? null,
      enteredAt: now.toISOString(),
      status: 'valid',
      ineligibleReason: null,
      claimedAt: null,
      prizeRole: null,
    });
  }
}

export function withdrawGiveaway(store: Store, giveaway: GiveawayRow, userId: number): void {
  if (giveaway.status !== 'active') throw new ApiError('giveaway_closed', 400);
  const entry = store.getGiveawayEntry(giveaway.id, userId);
  if (!entry || entry.status !== 'valid') throw notFound();
  store.updateGiveawayEntry(giveaway.id, userId, { status: 'withdrawn' });
}

export function claimGiveaway(
  store: Store,
  giveaway: GiveawayRow,
  userId: number,
  now: Date = new Date(),
): void {
  if (giveaway.status !== 'drawn' || !giveaway.drawnAt) {
    throw new ApiError('giveaway_closed', 400);
  }
  const entry = store.getGiveawayEntry(giveaway.id, userId);
  if (!entry || entry.prizeRole !== 'winner') throw new ApiError('not_member', 403);
  if (entry.claimedAt) return; // idempotent re-claim
  const deadline = new Date(new Date(giveaway.drawnAt).getTime() + WINNER_CLAIM_HOURS * 60 * 60 * 1000);
  if (now > deadline) throw new ApiError('giveaway_closed', 400);
  store.updateGiveawayEntry(giveaway.id, userId, { claimedAt: now.toISOString() });
}

export function cancelGiveaway(store: Store, giveaway: GiveawayRow, reason: string): void {
  if (giveaway.status !== 'active') throw new ApiError('giveaway_closed', 400);
  if (!reason || reason.trim().length === 0 || reason.length > 512) throw invalidInput();
  store.updateGiveaway(giveaway.id, { status: 'cancelled', cancelReason: reason.trim() });
}

export type DrawOutcome =
  | { status: 'drawn'; winners: number[]; reserves: number[] }
  | { status: 'already' }
  | { status: 'deferred'; reason: string };

/**
 * The draw procedure: freeze → re-check every valid entry's membership
 * (never draw with incomplete data) → drawWinners → store + reveal seed.
 * Idempotent: re-running on a drawn giveaway is a no-op.
 */
export async function runGiveawayDraw(
  store: Store,
  api: TelegramApi,
  giveawayId: number,
  now: Date = new Date(),
  opts: { retryDelayMs?: number } = {},
): Promise<DrawOutcome> {
  const giveaway = store.getGiveaway(giveawayId);
  if (!giveaway) throw notFound();
  if (giveaway.status === 'drawn' || giveaway.status === 'cancelled') {
    return { status: 'already' };
  }
  if (giveaway.status !== 'active' && giveaway.status !== 'frozen') {
    throw new ApiError('giveaway_closed', 400);
  }
  if (giveaway.status === 'active') {
    store.updateGiveaway(giveaway.id, { status: 'frozen' });
  }
  const entries = store
    .listGiveawayEntries(giveaway.id)
    .filter((e) => e.status === 'valid');
  const eligibleIds: number[] = [];
  for (const entry of entries) {
    let check: { eligible: boolean; reason?: string };
    try {
      check = await checkEntryEligibility(api, giveaway, entry.userId, {
        retryDelayMs: opts.retryDelayMs,
      });
    } catch (err) {
      if (err instanceof IncompleteMembershipError) {
        // Leave the giveaway frozen; the worker delays the job 5 min.
        return { status: 'deferred', reason: err.message };
      }
      throw err;
    }
    if (!check.eligible) {
      store.updateGiveawayEntry(giveaway.id, entry.userId, {
        status: 'ineligible',
        ineligibleReason: check.reason ?? 'left_group',
      });
    } else {
      eligibleIds.push(entry.userId);
    }
  }
  eligibleIds.sort((a, b) => a - b);
  const listHash = participantListHash(eligibleIds);
  const { winners, reserves } = drawWinners(
    eligibleIds,
    giveaway.seed,
    giveaway.winnerCount,
    giveaway.reserveCount,
  );
  store.updateGiveaway(giveaway.id, {
    status: 'drawn',
    winnerIds: winners,
    reserveIds: reserves,
    drawnAt: now.toISOString(),
    listHash,
  });
  for (const id of winners) {
    store.updateGiveawayEntry(giveaway.id, id, { prizeRole: 'winner' });
  }
  for (const id of reserves) {
    store.updateGiveawayEntry(giveaway.id, id, { prizeRole: 'reserve' });
  }
  return { status: 'drawn', winners, reserves };
}

export function promoteUnclaimedWinnersFor(
  store: Store,
  giveaway: GiveawayRow,
  now: Date = new Date(),
): Array<{ oldWinnerId: number; newWinnerId: number }> {
  if (giveaway.status !== 'drawn' || !giveaway.drawnAt) return [];
  const claimDeadline = new Date(
    new Date(giveaway.drawnAt).getTime() + WINNER_CLAIM_HOURS * 60 * 60 * 1000,
  );
  if (now <= claimDeadline) return [];
  const entries = store.listGiveawayEntries(giveaway.id);
  const promotions: Array<{ oldWinnerId: number; newWinnerId: number }> = [];
  let winnerIds = [...giveaway.winnerIds];
  const reserveIds = [...giveaway.reserveIds];
  for (const winnerId of [...winnerIds]) {
    const entry = entries.find((e) => e.userId === winnerId);
    if (!entry || entry.claimedAt) continue;
    const reserveId = reserveIds.shift();
    if (reserveId === undefined) continue;
    store.updateGiveawayEntry(giveaway.id, winnerId, {
      prizeRole: null,
      ineligibleReason: 'unclaimed_48h',
    });
    store.updateGiveawayEntry(giveaway.id, reserveId, { prizeRole: 'winner' });
    winnerIds = winnerIds.map((id) => (id === winnerId ? reserveId : id));
    promotions.push({ oldWinnerId: winnerId, newWinnerId: reserveId });
  }
  if (promotions.length > 0) {
    store.updateGiveaway(giveaway.id, { winnerIds, reserveIds });
  }
  return promotions;
}

// ---------------------------------------------------------------------------
// Polls & quizzes
// ---------------------------------------------------------------------------

export function createPoll(
  store: Store,
  group: GroupRow,
  createdBy: number,
  input: ParsedPollInput,
  now: Date = new Date(),
): PollRow {
  const caps = planCaps(group, now);
  const active = store.getActiveToolsCount(group.id);
  if (active.polls >= caps.maxActivePolls) {
    throw new ApiError('generic', 403);
  }
  const id = store.createPoll({
    groupId: group.id,
    kind: input.kind,
    question: input.question,
    options: input.options,
    maxChoices: input.maxChoices,
    correctOption: input.correctOption,
    explanation: input.explanation,
    anonymous: input.anonymous,
    deadlineAt: input.deadlineAt.toISOString(),
    closed: false,
    publicToken: publicToken(),
    createdBy,
    createdAt: now.toISOString(),
  });
  store.addJob({
    kind: 'poll_close',
    targetId: id,
    groupId: group.id,
    runAt: input.deadlineAt.toISOString(),
  });
  const row = store.getPoll(id);
  if (!row) throw new Error('poll just created but not found');
  return row;
}

export function votePoll(
  store: Store,
  poll: PollRow,
  user: { id: number; firstName: string; username?: string | null },
  choices: number[],
  answerMs: number,
  now: Date = new Date(),
): void {
  if (poll.closed || new Date(poll.deadlineAt) <= now) {
    throw new ApiError('poll_closed', 400);
  }
  if (!Array.isArray(choices) || choices.length === 0 || choices.length > poll.maxChoices) {
    throw invalidInput();
  }
  const unique = new Set<number>();
  for (const c of choices) {
    if (!Number.isInteger(c) || c < 0 || c >= poll.options.length) throw invalidInput();
    unique.add(c);
  }
  if (unique.size !== choices.length) throw invalidInput();
  const clampedMs = Math.max(0, Math.min(Math.floor(answerMs) || 0, 30_000));
  store.upsertPollVote({
    pollId: poll.id,
    userId: user.id,
    choices: [...unique].sort((a, b) => a - b),
    answerMs: clampedMs,
    votedAt: now.toISOString(),
  });
}

export interface QuizLeaderboardEntry {
  userId: number;
  firstName: string;
  points: number;
}

export function quizLeaderboard(store: Store, poll: PollRow): QuizLeaderboardEntry[] | null {
  if (poll.kind !== 'quiz' || poll.correctOption === null) return null;
  const votes = store.listPollVotes(poll.id);
  const byUser = new Map<number, { firstName: string; points: number }>();
  for (const vote of votes) {
    const correct = vote.choices.length === 1 && vote.choices[0] === poll.correctOption;
    const points = quizPoints(correct, vote.answerMs);
    const prev = byUser.get(vote.userId);
    if (prev) {
      prev.points = Math.max(prev.points, points);
    } else {
      const user = store.getUser(vote.userId);
      byUser.set(vote.userId, {
        firstName: user?.firstName ?? '',
        points,
      });
    }
  }
  return [...byUser.entries()]
    .map(([userId, v]) => ({ userId, firstName: v.firstName, points: v.points }))
    .sort((a, b) => b.points - a.points || a.userId - b.userId);
}

export function closePoll(store: Store, poll: PollRow): { already: boolean } {
  if (poll.closed) return { already: true };
  store.updatePoll(poll.id, { closed: true });
  return { already: false };
}

export function pollCounts(store: Store, poll: PollRow): { counts: number[]; totalVotes: number } {
  const counts = new Array<number>(poll.options.length).fill(0);
  const votes = store.listPollVotes(poll.id);
  for (const vote of votes) {
    for (const c of vote.choices) counts[c] += 1;
  }
  return { counts, totalVotes: votes.length };
}

export function pollCsv(store: Store, poll: PollRow): string {
  const { counts, totalVotes } = pollCounts(store, poll);
  const esc = (s: string): string => `"${s.replaceAll('"', '""')}"`;
  const lines = ['option,votes,percentage'];
  poll.options.forEach((opt, i) => {
    const pct = totalVotes === 0 ? '0.0' : ((counts[i] / totalVotes) * 100).toFixed(1);
    lines.push(`${esc(opt)},${counts[i]},${pct}`);
  });
  if (poll.kind === 'quiz' && poll.correctOption !== null) {
    lines.push('', `correct_option,${poll.options[poll.correctOption] ?? ''}`);
  }
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Events / RSVP
// ---------------------------------------------------------------------------

export function createEvent(
  store: Store,
  group: GroupRow,
  createdBy: number,
  input: ParsedEventInput,
  now: Date = new Date(),
): EventRow {
  const caps = planCaps(group, now);
  const active = store.getActiveToolsCount(group.id);
  if (active.events >= caps.maxActiveEvents) {
    throw new ApiError('generic', 403);
  }
  const id = store.createEvent({
    groupId: group.id,
    title: input.title,
    description: input.description,
    startsAt: input.startsAt.toISOString(),
    location: input.location,
    link: input.link,
    capacity: input.capacity,
    cancelled: false,
    publicToken: publicToken(),
    createdBy,
    createdAt: now.toISOString(),
  });
  const startsMs = input.startsAt.getTime();
  const reminder24h = new Date(startsMs - 24 * 60 * 60 * 1000);
  const reminder1h = new Date(startsMs - 60 * 60 * 1000);
  if (reminder24h > now) {
    store.addJob({
      kind: 'event_reminder',
      targetId: id,
      groupId: group.id,
      runAt: reminder24h.toISOString(),
      meta: JSON.stringify({ reminder: '24h' }),
    });
  }
  if (reminder1h > now) {
    store.addJob({
      kind: 'event_reminder',
      targetId: id,
      groupId: group.id,
      runAt: reminder1h.toISOString(),
      meta: JSON.stringify({ reminder: '1h' }),
    });
  }
  // Membership re-check at event start (leavers are dropped).
  store.addJob({
    kind: 'event_reminder',
    targetId: id,
    groupId: group.id,
    runAt: input.startsAt.toISOString(),
    meta: JSON.stringify({ reminder: 'start_check' }),
  });
  const row = store.getEvent(id);
  if (!row) throw new Error('event just created but not found');
  return row;
}

export interface RsvpResult {
  status: RsvpChoice;
  waitlistPosition: number;
  /** The user promoted from the waitlist by this change (notify them). */
  promotedUserId: number | null;
}

function nextWaitlistPosition(rsvps: Array<{ status: RsvpChoice; waitlistPosition: number }>): number {
  let max = 0;
  for (const r of rsvps) {
    if (r.status === 'waitlist' && r.waitlistPosition > max) max = r.waitlistPosition;
  }
  return max + 1;
}

/**
 * Set an RSVP. Capacity: when `coming` is at cap, a new `coming` goes to
 * the waitlist. Cancelling a `coming` auto-promotes the first waitlisted
 * user (lowest position).
 */
export function setRsvp(
  store: Store,
  event: EventRow,
  user: { id: number; firstName: string; username?: string | null },
  status: RsvpChoice,
  now: Date = new Date(),
): RsvpResult {
  if (event.cancelled) throw new ApiError('invalid_input', 400);
  if (new Date(event.startsAt) <= now) throw new ApiError('invalid_input', 400);
  if (status !== 'coming' && status !== 'maybe' && status !== 'not_coming') {
    throw invalidInput();
  }
  const group = store.getGroup(event.groupId);
  if (!group) throw notFound();
  const caps = planCaps(group, now);
  const rsvps = store.listEventRsvps(event.id);
  const existing = rsvps.find((r) => r.userId === user.id);
  const wasComing = existing?.status === 'coming';

  // Effective `coming` cap: the event's own capacity (0 = unlimited) and
  // the plan's max `coming` responses, whichever is smaller.
  const planCap = caps.maxComingResponses;
  const effectiveCap =
    event.capacity > 0 ? Math.min(event.capacity, planCap) : planCap;
  let newStatus: RsvpChoice = status;
  let position = 0;
  if (status === 'coming') {
    const comingCount = rsvps.filter(
      (r) => r.status === 'coming' && r.userId !== user.id,
    ).length;
    if (comingCount >= effectiveCap) {
      if (existing?.status === 'waitlist') {
        position = existing.waitlistPosition;
      } else {
        position = nextWaitlistPosition(rsvps);
      }
      newStatus = 'waitlist';
    }
  }

  store.upsertEventRsvp({
    eventId: event.id,
    userId: user.id,
    firstName: user.firstName,
    username: user.username ?? null,
    status: newStatus,
    waitlistPosition: position,
    updatedAt: now.toISOString(),
  });

  let promotedUserId: number | null = null;
  if (wasComing && newStatus !== 'coming') {
    promotedUserId = promoteFirstWaitlisted(store, event.id, now);
  }
  return { status: newStatus, waitlistPosition: position, promotedUserId };
}

/** Promote the first waitlisted user (lowest position) to `coming`. */
export function promoteFirstWaitlisted(
  store: Store,
  eventId: number,
  now: Date = new Date(),
): number | null {
  const rsvps = store.listEventRsvps(eventId);
  const waitlisted = rsvps
    .filter((r) => r.status === 'waitlist')
    .sort((a, b) => a.waitlistPosition - b.waitlistPosition);
  const first = waitlisted[0];
  if (!first) return null;
  store.upsertEventRsvp({
    ...first,
    status: 'coming',
    waitlistPosition: 0,
    updatedAt: now.toISOString(),
  });
  return first.userId;
}

export function cancelEvent(store: Store, event: EventRow): void {
  if (event.cancelled) throw new ApiError('invalid_input', 400);
  store.updateEvent(event.id, { cancelled: true });
}

export function eventCounts(store: Store, eventId: number): {
  coming: number;
  maybe: number;
  notComing: number;
  waitlist: number;
} {
  const counts = { coming: 0, maybe: 0, notComing: 0, waitlist: 0 };
  for (const r of store.listEventRsvps(eventId)) {
    if (r.status === 'coming') counts.coming += 1;
    else if (r.status === 'maybe') counts.maybe += 1;
    else if (r.status === 'not_coming') counts.notComing += 1;
    else counts.waitlist += 1;
  }
  return counts;
}

export function eventCsv(store: Store, event: EventRow): string {
  const esc = (s: string): string => `"${s.replaceAll('"', '""')}"`;
  const lines = ['first_name,username,status,waitlist_position'];
  for (const r of store.listEventRsvps(event.id)) {
    lines.push(
      `${esc(r.firstName)},${esc(r.username ?? '')},${r.status},${r.waitlistPosition}`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * At event start, drop attendees who left the group (membership re-check,
 * same rule as the draw). Returns the dropped user ids; waitlisted users
 * are promoted into freed `coming` slots.
 */
export async function dropEventLeavers(
  store: Store,
  api: TelegramApi,
  event: EventRow,
  opts: { retryDelayMs?: number } = {},
): Promise<{ dropped: number[]; promoted: number[] }> {
  const rsvps = store.listEventRsvps(event.id);
  const dropped: number[] = [];
  const promoted: number[] = [];
  for (const rsvp of rsvps) {
    if (rsvp.status !== 'coming' && rsvp.status !== 'maybe') continue;
    let member: ChatMemberInfo | null = null;
    let failed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        member = await api.getChatMember(event.groupId, rsvp.userId);
        failed = false;
        break;
      } catch {
        failed = true;
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, opts.retryDelayMs ?? 200));
        }
      }
    }
    if (failed || member === null || !isMemberStatus(member.status)) {
      store.deleteEventRsvp(event.id, rsvp.userId);
      dropped.push(rsvp.userId);
    }
  }
  // Fill freed `coming` slots from the waitlist.
  if (dropped.length > 0 && event.capacity > 0) {
    const counts = eventCounts(store, event.id);
    let free = event.capacity - counts.coming;
    while (free > 0) {
      const promotedId = promoteFirstWaitlisted(store, event.id);
      if (promotedId === null) break;
      promoted.push(promotedId);
      free -= 1;
    }
  }
  return { dropped, promoted };
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------

/** Language for a user: their stored preference, else their Telegram code, else default. */
export function resolveUserLanguage(
  store: Store,
  userId: number,
  telegramLanguageCode?: string,
): LanguageCode {
  const stored = store.getUser(userId);
  if (stored) return stored.language;
  if (telegramLanguageCode) {
    const matched = ((): LanguageCode | null => {
      const primary = telegramLanguageCode.trim().toLowerCase().split(/[-_]/)[0];
      return isSupportedLanguage(primary) ? primary : null;
    })();
    if (matched) return matched;
  }
  return DEFAULT_LANGUAGE;
}

export type { CreateEventRequest, CreateGiveawayRequest, CreatePollRequest };
