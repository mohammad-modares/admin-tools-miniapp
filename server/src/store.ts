import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LanguageCode } from '../../src/shared/languages.js';
import type {
  EventRow,
  EventRsvpRow,
  FaqRuleRow,
  GiveawayEntryRow,
  GiveawayRow,
  GroupRow,
  InviteRow,
  JobRow,
  MembershipRow,
  ModLogRow,
  ModSettingsRow,
  ModWarningRow,
  PaymentRow,
  PollRow,
  PollVoteRow,
  ScheduledPostRow,
  ToolSummary,
  UserRow,
} from '../../src/shared/types.js';

const require = createRequire(import.meta.url);

/**
 * Data directory: always <repo>/server/data, whether the code runs from
 * src/ (tsx dev) or dist/server/src/ (compiled build). Never under dist/,
 * so `npm run build` (rm -rf dist) can never wipe the database.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = HERE.includes(`${sep}dist${sep}`)
  ? join(HERE, '..', '..', '..', 'data')
  : join(HERE, '..', 'data');

/**
 * Storage for groups, users, giveaways, polls, events, payments and jobs.
 *
 * Primary backend: Node's built-in SQLite (node:sqlite). If it cannot be
 * loaded (old Node), falls back to a JSON file store under server/data/.
 * The rest of the server only talks to the `Store` interface.
 *
 * group_admins is deliberately NOT a table: admin status is checked live
 * via getChatMember (see services.ts) with a 10-min in-memory cache.
 *
 * Jobs carry an internal `meta` JSON string (not part of the shared
 * JobRow type) so the worker can distinguish e.g. the 24h vs 1h event
 * reminder, or a bot-removed cleanup job from a subscription-expiry
 * reminder. Payments likewise carry an internal `payload` (the Stars
 * invoice payload) used to match successful_payment webhooks.
 */

export type StoredJob = JobRow & { meta?: string };

export interface UserDataSummary {
  giveawayEntries: number;
  pollVotes: number;
  eventRsvps: number;
  payments: number;
}

export interface Store {
  // -- users ---------------------------------------------------------------
  upsertUser(user: {
    id: number;
    firstName: string;
    username?: string | null;
    language?: LanguageCode;
  }): void;
  getUser(id: number): UserRow | null;

  // -- groups --------------------------------------------------------------
  upsertGroup(group: GroupRow): void;
  getGroup(id: number): GroupRow | null;
  /** All known groups, by title (used by GET /api/me/groups). */
  listGroups(): GroupRow[];
  updateGroup(
    id: number,
    patch: Partial<
      Pick<
        GroupRow,
        | 'title'
        | 'defaultLanguage'
        | 'timezone'
        | 'plan'
        | 'subscriptionEndsAt'
        | 'trialEndsAt'
        | 'status'
      >
    >,
  ): void;

  // -- giveaways -----------------------------------------------------------
  createGiveaway(g: Omit<GiveawayRow, 'id'>): number;
  getGiveaway(id: number): GiveawayRow | null;
  getGiveawayByToken(token: string): GiveawayRow | null;
  listGiveawaysByGroup(groupId: number): GiveawayRow[];
  updateGiveaway(
    id: number,
    patch: Partial<
      Pick<
        GiveawayRow,
        'status' | 'winnerIds' | 'reserveIds' | 'drawnAt' | 'listHash' | 'cancelReason'
      >
    >,
  ): void;
  addGiveawayEntry(e: GiveawayEntryRow): void;
  getGiveawayEntry(giveawayId: number, userId: number): GiveawayEntryRow | null;
  listGiveawayEntries(giveawayId: number): GiveawayEntryRow[];
  updateGiveawayEntry(
    giveawayId: number,
    userId: number,
    patch: Partial<
      Pick<GiveawayEntryRow, 'status' | 'ineligibleReason' | 'claimedAt' | 'prizeRole'>
    >,
  ): void;
  /** User ids that won a giveaway in this group since `sinceIso`. */
  getRecentWinnerIds(groupId: number, sinceIso: string): number[];

  // -- polls ---------------------------------------------------------------
  createPoll(p: Omit<PollRow, 'id'>): number;
  getPoll(id: number): PollRow | null;
  getPollByToken(token: string): PollRow | null;
  listPollsByGroup(groupId: number): PollRow[];
  updatePoll(id: number, patch: Partial<Pick<PollRow, 'closed'>>): void;
  upsertPollVote(v: PollVoteRow): void;
  getPollVote(pollId: number, userId: number): PollVoteRow | null;
  listPollVotes(pollId: number): PollVoteRow[];

  // -- events --------------------------------------------------------------
  createEvent(e: Omit<EventRow, 'id'>): number;
  getEvent(id: number): EventRow | null;
  getEventByToken(token: string): EventRow | null;
  listEventsByGroup(groupId: number): EventRow[];
  updateEvent(id: number, patch: Partial<Pick<EventRow, 'cancelled'>>): void;
  upsertEventRsvp(r: EventRsvpRow): void;
  getEventRsvp(eventId: number, userId: number): EventRsvpRow | null;
  listEventRsvps(eventId: number): EventRsvpRow[];
  deleteEventRsvp(eventId: number, userId: number): void;

  // -- payments ------------------------------------------------------------
  addPayment(p: Omit<PaymentRow, 'id' | 'createdAt'> & { payload?: string }): number;
  getPayment(id: number): PaymentRow | null;
  getPaymentByChargeId(chargeId: string): PaymentRow | null;
  getPaymentByPayload(payload: string): PaymentRow | null;
  updatePayment(
    id: number,
    patch: Partial<
      Pick<PaymentRow, 'status' | 'periodStartAt' | 'periodEndAt' | 'chargeId'>
    >,
  ): void;
  listPaymentsByGroup(groupId: number): PaymentRow[];

  // -- jobs ----------------------------------------------------------------
  addJob(j: Omit<JobRow, 'id' | 'status' | 'attempts' | 'lastError'> & { meta?: string }): number;
  /** Due pending jobs, oldest first; claiming bumps `attempts` by 1. */
  claimDueJobs(nowIso: string, limit: number): StoredJob[];
  markJobDone(id: number): void;
  /** attempts >= 3 → status 'failed', otherwise stays pending. */
  markJobFailed(id: number, error: string): void;
  /** Push a pending job's runAt into the future (e.g. draw with bad data). */
  delayJob(id: number, runAt: string, error?: string): void;
  /** Stop a group's pending jobs (bot removed from the group). */
  cancelJobsForGroup(groupId: number): void;

  // -- tool messages -------------------------------------------------------
  setToolMessage(kind: string, toolId: number, chatId: number, messageId: number): void;
  getToolMessage(kind: string, toolId: number): { chatId: number; messageId: number } | null;

  // -- dashboard / reports ---------------------------------------------------
  getGroupTools(groupId: number): ToolSummary[];
  getActiveToolsCount(groupId: number): { giveaways: number; polls: number; events: number };
  getCumulativeQuizScores(groupId: number): Array<{
    userId: number;
    firstName: string;
    points: number;
  }>;

  // -- privacy ---------------------------------------------------------------
  deleteGroupData(groupId: number): void;
  deleteUserData(userId: number): void;
  getUserDataSummary(userId: number): UserDataSummary;

  // -- moderation / welcome / FAQ (new tools, Dec 2026) ----------------------
  /** Creates the defaults row when the group has none yet. */
  getModSettings(groupId: number): ModSettingsRow;
  updateModSettings(groupId: number, patch: Partial<ModSettingsRow>): ModSettingsRow;
  addModWarning(w: Omit<ModWarningRow, 'id' | 'createdAt'>): number;
  listModWarnings(groupId: number, limit: number): ModWarningRow[];
  countWarnings(groupId: number, userId: number): number;
  addModLog(e: Omit<ModLogRow, 'id' | 'createdAt'>): void;
  listModLog(groupId: number, limit: number): ModLogRow[];
  createFaqRule(r: Omit<FaqRuleRow, 'id' | 'createdAt'>): number;
  listFaqRules(groupId: number): FaqRuleRow[];
  deleteFaqRule(id: number): void;

  // -- analytics (new tools, Dec 2026) ---------------------------------------
  incrementMessageCount(groupId: number, userId: number, day: string, hour?: number): void;
  /** One entry per day in the window (today backwards), zero-filled, ascending. */
  getMessagesPerDay(groupId: number, days: number): Array<{ day: string; count: number }>;
  getTopMembers(
    groupId: number,
    days: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }>;
  /** Hour 0–23 UTC, summed over the window; all 24 hours returned. */
  getBusyHours(groupId: number, days: number): Array<{ hour: number; count: number }>;
  /**
   * Members with 0 messages in the window. There is no group member
   * roster in Telegram (getChatMember is per-user), so the roster is
   * approximated from users known to this group (message_stats history
   * + giveaway/poll/event participation); see CONTRACT.md.
   */
  getInactiveMembers(
    groupId: number,
    days: number,
  ): Array<{ userId: number; firstName: string; lastActiveAt: string }>;

  // -- scheduled posts (new tools, Dec 2026) ----------------------------------
  createScheduledPost(
    p: Omit<ScheduledPostRow, 'id' | 'createdAt' | 'status' | 'sentMessageId'>,
  ): number;
  listScheduledPosts(groupId: number): ScheduledPostRow[];
  getScheduledPost(id: number): ScheduledPostRow | null;
  updateScheduledPost(
    id: number,
    patch: Partial<Pick<ScheduledPostRow, 'status' | 'sentMessageId'>>,
  ): void;

  // -- paid membership / invites (new tools, Dec 2026) ------------------------
  upsertMembership(m: MembershipRow): void;
  getMembership(groupId: number, userId: number): MembershipRow | null;
  listMemberships(groupId: number): MembershipRow[];
  /** No-op when the invitee is already recorded for this group. */
  recordInvite(
    groupId: number,
    inviterUserId: number,
    inviteeUserId: number,
    joinedAt: string,
  ): void;
  getInviteLeaderboard(
    groupId: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }>;
  /**
   * All recorded invites for a group (joinedAt ascending). Added for
   * analytics' `membersJoined` (invites in the window) — the plan
   * counts `invites` rows in the window but no store method exposed
   * them; this is the smallest read-only addition that makes it
   * possible (feature agent C, Dec 2026).
   */
  listInvites(groupId: number): InviteRow[];

  close(): void;
}

// ---------------------------------------------------------------------------
// SQLite backend
// ---------------------------------------------------------------------------

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS groups (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    default_language TEXT NOT NULL DEFAULT 'en',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    plan TEXT NOT NULL DEFAULT 'free',
    subscription_ends_at TEXT,
    trial_ends_at TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    first_name TEXT NOT NULL,
    username TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    last_seen_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS giveaways (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    winner_count INTEGER NOT NULL,
    reserve_count INTEGER NOT NULL DEFAULT 0,
    deadline_at TEXT NOT NULL,
    required_channels TEXT NOT NULL DEFAULT '[]',
    min_membership_days INTEGER NOT NULL DEFAULT 0,
    exclude_recent_winners INTEGER NOT NULL DEFAULT 0,
    seed_commitment TEXT NOT NULL,
    seed TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    winner_ids TEXT NOT NULL DEFAULT '[]',
    reserve_ids TEXT NOT NULL DEFAULT '[]',
    drawn_at TEXT,
    list_hash TEXT,
    public_token TEXT NOT NULL UNIQUE,
    cancel_reason TEXT,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS giveaway_entries (
    giveaway_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    first_name TEXT NOT NULL,
    username TEXT,
    entered_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'valid',
    ineligible_reason TEXT,
    claimed_at TEXT,
    prize_role TEXT,
    PRIMARY KEY (giveaway_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS polls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    question TEXT NOT NULL,
    options TEXT NOT NULL,
    max_choices INTEGER NOT NULL DEFAULT 1,
    correct_option INTEGER,
    explanation TEXT NOT NULL DEFAULT '',
    anonymous INTEGER NOT NULL DEFAULT 0,
    deadline_at TEXT NOT NULL,
    closed INTEGER NOT NULL DEFAULT 0,
    public_token TEXT NOT NULL UNIQUE,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS poll_votes (
    poll_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    choices TEXT NOT NULL,
    answer_ms INTEGER NOT NULL DEFAULT 0,
    voted_at TEXT NOT NULL,
    PRIMARY KEY (poll_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    link TEXT NOT NULL DEFAULT '',
    capacity INTEGER NOT NULL DEFAULT 0,
    cancelled INTEGER NOT NULL DEFAULT 0,
    public_token TEXT NOT NULL UNIQUE,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS event_rsvps (
    event_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    first_name TEXT NOT NULL,
    username TEXT,
    status TEXT NOT NULL,
    waitlist_position INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (event_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    payer_user_id INTEGER NOT NULL,
    amount_stars INTEGER NOT NULL,
    charge_id TEXT NOT NULL DEFAULT '',
    period_start_at TEXT NOT NULL,
    period_end_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'issued',
    payload TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS payments_charge_id_unique
    ON payments (charge_id) WHERE charge_id != '';
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    target_id INTEGER NOT NULL,
    group_id INTEGER NOT NULL,
    run_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    meta TEXT
  );
  CREATE TABLE IF NOT EXISTS tool_messages (
    kind TEXT NOT NULL,
    tool_id INTEGER NOT NULL,
    chat_id INTEGER NOT NULL,
    message_id INTEGER NOT NULL,
    PRIMARY KEY (kind, tool_id)
  );
  -- New tools (Dec 2026). mod_settings is one row per group, created
  -- with defaults on first read (see getModSettings).
  CREATE TABLE IF NOT EXISTS mod_settings (
    group_id INTEGER PRIMARY KEY,
    anti_spam_enabled INTEGER NOT NULL DEFAULT 0,
    verify_new_members INTEGER NOT NULL DEFAULT 0,
    new_member_grace_hours INTEGER NOT NULL DEFAULT 24,
    restrict_links_new_members INTEGER NOT NULL DEFAULT 1,
    flood_max_messages INTEGER NOT NULL DEFAULT 5,
    flood_window_seconds INTEGER NOT NULL DEFAULT 10,
    warn_threshold INTEGER NOT NULL DEFAULT 3,
    warn_action TEXT NOT NULL DEFAULT 'mute',
    mute_minutes INTEGER NOT NULL DEFAULT 60,
    banned_words TEXT NOT NULL DEFAULT '[]',
    lockdown INTEGER NOT NULL DEFAULT 0,
    welcome_enabled INTEGER NOT NULL DEFAULT 0,
    welcome_text TEXT NOT NULL DEFAULT '',
    rules_text TEXT NOT NULL DEFAULT '',
    faq_enabled INTEGER NOT NULL DEFAULT 0,
    paid_membership_enabled INTEGER NOT NULL DEFAULT 0,
    membership_price_stars INTEGER NOT NULL DEFAULT 50,
    membership_days INTEGER NOT NULL DEFAULT 30,
    invite_contest_enabled INTEGER NOT NULL DEFAULT 0,
    invite_contest_ends_at TEXT
  );
  CREATE TABLE IF NOT EXISTS mod_warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    action TEXT,
    warned_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mod_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    actor_user_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    target_user_id INTEGER,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS faq_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    keywords TEXT NOT NULL DEFAULT '[]',
    reply TEXT NOT NULL,
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  -- message_stats stores aggregate counts only — NEVER message text
  -- (privacy decision, see CONTRACT.md). The plan's day-only key cannot
  -- support getBusyHours, so the key is (group_id, user_id, day, hour):
  -- hour is the UTC hour the message was counted in (0–23).
  CREATE TABLE IF NOT EXISTS message_stats (
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    day TEXT NOT NULL,
    hour INTEGER NOT NULL DEFAULT 0,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, user_id, day, hour)
  );
  CREATE TABLE IF NOT EXISTS scheduled_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    send_at TEXT NOT NULL,
    pin INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    sent_message_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS memberships (
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    charge_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL,
    inviter_user_id INTEGER NOT NULL,
    invitee_user_id INTEGER NOT NULL,
    joined_at TEXT NOT NULL,
    UNIQUE (group_id, invitee_user_id)
  );
`;

type SqlRow = Record<string, unknown>;

function bool(v: unknown): boolean {
  return (v as number) === 1;
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The mod_settings defaults from the seven-tools plan (§3/§11). */
export function defaultModSettings(groupId: number): ModSettingsRow {
  return {
    groupId,
    antiSpamEnabled: false,
    verifyNewMembers: false,
    newMemberGraceHours: 24,
    restrictLinksNewMembers: true,
    floodMaxMessages: 5,
    floodWindowSeconds: 10,
    warnThreshold: 3,
    warnAction: 'mute',
    muteMinutes: 60,
    bannedWords: [],
    lockdown: false,
    welcomeEnabled: false,
    welcomeText: '',
    rulesText: '',
    faqEnabled: false,
    paidMembershipEnabled: false,
    membershipPriceStars: 50,
    membershipDays: 30,
    inviteContestEnabled: false,
    inviteContestEndsAt: null,
  };
}

/** 'YYYY-MM-DD' for `daysBack` days before today (UTC). */
function dayOffset(daysBack: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysBack);
  return d.toISOString().slice(0, 10);
}

/** Ascending list of 'YYYY-MM-DD' days covering the last `days` days (incl. today). */
function windowDays(days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(dayOffset(i));
  return out;
}

/** First day of the window (inclusive) for the last `days` days. */
function windowStartDay(days: number): string {
  return dayOffset(Math.max(days, 1) - 1);
}

/** Last activity as an end-of-day ISO timestamp for a message_stats day. */
function dayEndIso(day: string): string {
  return `${day}T23:59:59.999Z`;
}

class SqliteStore implements Store {
  private db: import('node:sqlite').DatabaseSync;

  constructor(path: string) {
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(SCHEMA);
  }

  // -- users ---------------------------------------------------------------
  upsertUser(user: { id: number; firstName: string; username?: string | null; language?: LanguageCode }): void {
    this.db
      .prepare(
        `INSERT INTO users (id, first_name, username, language, last_seen_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name,
           username = excluded.username, language = excluded.language,
           last_seen_at = excluded.last_seen_at`,
      )
      .run(
        user.id,
        user.firstName,
        user.username ?? null,
        user.language ?? 'en',
        new Date().toISOString(),
      );
  }

  getUser(id: number): UserRow | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToUser(row) : null;
  }

  // -- groups --------------------------------------------------------------
  upsertGroup(group: GroupRow): void {
    this.db
      .prepare(
        `INSERT INTO groups (id, title, default_language, timezone, plan,
           subscription_ends_at, trial_ends_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title,
           default_language = excluded.default_language,
           timezone = excluded.timezone, plan = excluded.plan,
           subscription_ends_at = excluded.subscription_ends_at,
           trial_ends_at = excluded.trial_ends_at, status = excluded.status`,
      )
      .run(
        group.id,
        group.title,
        group.defaultLanguage,
        group.timezone,
        group.plan,
        group.subscriptionEndsAt,
        group.trialEndsAt,
        group.status,
        group.createdAt,
      );
  }

  getGroup(id: number): GroupRow | null {
    const row = this.db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToGroup(row) : null;
  }

  listGroups(): GroupRow[] {
    const rows = this.db.prepare('SELECT * FROM groups ORDER BY title ASC').all() as SqlRow[];
    return rows.map((row) => this.rowToGroup(row));
  }

  updateGroup(id: number, patch: Parameters<Store['updateGroup']>[1]): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      title: patch.title,
      default_language: patch.defaultLanguage,
      timezone: patch.timezone,
      plan: patch.plan,
      subscription_ends_at: patch.subscriptionEndsAt,
      trial_ends_at: patch.trialEndsAt,
      status: patch.status,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE groups SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  }

  // -- giveaways -----------------------------------------------------------
  createGiveaway(g: Omit<GiveawayRow, 'id'>): number {
    const info = this.db
      .prepare(
        `INSERT INTO giveaways (group_id, title, description, winner_count,
           reserve_count, deadline_at, required_channels, min_membership_days,
           exclude_recent_winners, seed_commitment, seed, status, winner_ids,
           reserve_ids, drawn_at, list_hash, public_token, cancel_reason,
           created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        g.groupId,
        g.title,
        g.description,
        g.winnerCount,
        g.reserveCount,
        g.deadlineAt,
        JSON.stringify(g.requiredChannels),
        g.minMembershipDays,
        g.excludeRecentWinners ? 1 : 0,
        g.seedCommitment,
        g.seed,
        g.status,
        JSON.stringify(g.winnerIds),
        JSON.stringify(g.reserveIds),
        g.drawnAt,
        g.listHash,
        g.publicToken,
        g.cancelReason,
        g.createdBy,
        g.createdAt,
      );
    return Number(info.lastInsertRowid);
  }

  getGiveaway(id: number): GiveawayRow | null {
    const row = this.db.prepare('SELECT * FROM giveaways WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToGiveaway(row) : null;
  }

  getGiveawayByToken(token: string): GiveawayRow | null {
    const row = this.db.prepare('SELECT * FROM giveaways WHERE public_token = ?').get(token) as
      | SqlRow
      | undefined;
    return row ? this.rowToGiveaway(row) : null;
  }

  listGiveawaysByGroup(groupId: number): GiveawayRow[] {
    const rows = this.db
      .prepare('SELECT * FROM giveaways WHERE group_id = ? ORDER BY created_at DESC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToGiveaway(r));
  }

  updateGiveaway(id: number, patch: Parameters<Store['updateGiveaway']>[1]): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      status: patch.status,
      winner_ids: patch.winnerIds === undefined ? undefined : JSON.stringify(patch.winnerIds),
      reserve_ids: patch.reserveIds === undefined ? undefined : JSON.stringify(patch.reserveIds),
      drawn_at: patch.drawnAt,
      list_hash: patch.listHash,
      cancel_reason: patch.cancelReason,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE giveaways SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  }

  addGiveawayEntry(e: GiveawayEntryRow): void {
    this.db
      .prepare(
        `INSERT INTO giveaway_entries (giveaway_id, user_id, first_name, username,
           entered_at, status, ineligible_reason, claimed_at, prize_role)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        e.giveawayId,
        e.userId,
        e.firstName,
        e.username,
        e.enteredAt,
        e.status,
        e.ineligibleReason,
        e.claimedAt,
        e.prizeRole,
      );
  }

  getGiveawayEntry(giveawayId: number, userId: number): GiveawayEntryRow | null {
    const row = this.db
      .prepare('SELECT * FROM giveaway_entries WHERE giveaway_id = ? AND user_id = ?')
      .get(giveawayId, userId) as SqlRow | undefined;
    return row ? this.rowToGiveawayEntry(row) : null;
  }

  listGiveawayEntries(giveawayId: number): GiveawayEntryRow[] {
    const rows = this.db
      .prepare('SELECT * FROM giveaway_entries WHERE giveaway_id = ? ORDER BY entered_at ASC')
      .all(giveawayId) as SqlRow[];
    return rows.map((r) => this.rowToGiveawayEntry(r));
  }

  updateGiveawayEntry(
    giveawayId: number,
    userId: number,
    patch: Parameters<Store['updateGiveawayEntry']>[2],
  ): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      status: patch.status,
      ineligible_reason: patch.ineligibleReason,
      claimed_at: patch.claimedAt,
      prize_role: patch.prizeRole,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return;
    this.db
      .prepare(`UPDATE giveaway_entries SET ${sets.join(', ')} WHERE giveaway_id = ? AND user_id = ?`)
      .run(...values, giveawayId, userId);
  }

  getRecentWinnerIds(groupId: number, sinceIso: string): number[] {
    const rows = this.db
      .prepare(
        `SELECT winner_ids FROM giveaways
         WHERE group_id = ? AND status = 'drawn' AND drawn_at IS NOT NULL AND drawn_at >= ?`,
      )
      .all(groupId, sinceIso) as SqlRow[];
    const ids = new Set<number>();
    for (const row of rows) {
      for (const id of parseJsonArray<number>(row.winner_ids)) ids.add(id);
    }
    return [...ids];
  }

  // -- polls ---------------------------------------------------------------
  createPoll(p: Omit<PollRow, 'id'>): number {
    const info = this.db
      .prepare(
        `INSERT INTO polls (group_id, kind, question, options, max_choices,
           correct_option, explanation, anonymous, deadline_at, closed,
           public_token, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        p.groupId,
        p.kind,
        p.question,
        JSON.stringify(p.options),
        p.maxChoices,
        p.correctOption,
        p.explanation,
        p.anonymous ? 1 : 0,
        p.deadlineAt,
        p.closed ? 1 : 0,
        p.publicToken,
        p.createdBy,
        p.createdAt,
      );
    return Number(info.lastInsertRowid);
  }

  getPoll(id: number): PollRow | null {
    const row = this.db.prepare('SELECT * FROM polls WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToPoll(row) : null;
  }

  getPollByToken(token: string): PollRow | null {
    const row = this.db.prepare('SELECT * FROM polls WHERE public_token = ?').get(token) as
      | SqlRow
      | undefined;
    return row ? this.rowToPoll(row) : null;
  }

  listPollsByGroup(groupId: number): PollRow[] {
    const rows = this.db
      .prepare('SELECT * FROM polls WHERE group_id = ? ORDER BY created_at DESC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToPoll(r));
  }

  updatePoll(id: number, patch: Partial<Pick<PollRow, 'closed'>>): void {
    if (patch.closed !== undefined) {
      this.db.prepare('UPDATE polls SET closed = ? WHERE id = ?').run(patch.closed ? 1 : 0, id);
    }
  }

  upsertPollVote(v: PollVoteRow): void {
    this.db
      .prepare(
        `INSERT INTO poll_votes (poll_id, user_id, choices, answer_ms, voted_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(poll_id, user_id) DO UPDATE SET choices = excluded.choices,
           answer_ms = excluded.answer_ms, voted_at = excluded.voted_at`,
      )
      .run(v.pollId, v.userId, JSON.stringify(v.choices), v.answerMs, v.votedAt);
  }

  getPollVote(pollId: number, userId: number): PollVoteRow | null {
    const row = this.db
      .prepare('SELECT * FROM poll_votes WHERE poll_id = ? AND user_id = ?')
      .get(pollId, userId) as SqlRow | undefined;
    return row ? this.rowToPollVote(row) : null;
  }

  listPollVotes(pollId: number): PollVoteRow[] {
    const rows = this.db
      .prepare('SELECT * FROM poll_votes WHERE poll_id = ? ORDER BY voted_at ASC')
      .all(pollId) as SqlRow[];
    return rows.map((r) => this.rowToPollVote(r));
  }

  // -- events --------------------------------------------------------------
  createEvent(e: Omit<EventRow, 'id'>): number {
    const info = this.db
      .prepare(
        `INSERT INTO events (group_id, title, description, starts_at, location,
           link, capacity, cancelled, public_token, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        e.groupId,
        e.title,
        e.description,
        e.startsAt,
        e.location,
        e.link,
        e.capacity,
        e.cancelled ? 1 : 0,
        e.publicToken,
        e.createdBy,
        e.createdAt,
      );
    return Number(info.lastInsertRowid);
  }

  getEvent(id: number): EventRow | null {
    const row = this.db.prepare('SELECT * FROM events WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToEvent(row) : null;
  }

  getEventByToken(token: string): EventRow | null {
    const row = this.db.prepare('SELECT * FROM events WHERE public_token = ?').get(token) as
      | SqlRow
      | undefined;
    return row ? this.rowToEvent(row) : null;
  }

  listEventsByGroup(groupId: number): EventRow[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE group_id = ? ORDER BY created_at DESC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToEvent(r));
  }

  updateEvent(id: number, patch: Partial<Pick<EventRow, 'cancelled'>>): void {
    if (patch.cancelled !== undefined) {
      this.db.prepare('UPDATE events SET cancelled = ? WHERE id = ?').run(patch.cancelled ? 1 : 0, id);
    }
  }

  upsertEventRsvp(r: EventRsvpRow): void {
    this.db
      .prepare(
        `INSERT INTO event_rsvps (event_id, user_id, first_name, username, status,
           waitlist_position, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(event_id, user_id) DO UPDATE SET first_name = excluded.first_name,
           username = excluded.username, status = excluded.status,
           waitlist_position = excluded.waitlist_position,
           updated_at = excluded.updated_at`,
      )
      .run(r.eventId, r.userId, r.firstName, r.username, r.status, r.waitlistPosition, r.updatedAt);
  }

  getEventRsvp(eventId: number, userId: number): EventRsvpRow | null {
    const row = this.db
      .prepare('SELECT * FROM event_rsvps WHERE event_id = ? AND user_id = ?')
      .get(eventId, userId) as SqlRow | undefined;
    return row ? this.rowToEventRsvp(row) : null;
  }

  listEventRsvps(eventId: number): EventRsvpRow[] {
    const rows = this.db
      .prepare('SELECT * FROM event_rsvps WHERE event_id = ? ORDER BY updated_at ASC')
      .all(eventId) as SqlRow[];
    return rows.map((r) => this.rowToEventRsvp(r));
  }

  deleteEventRsvp(eventId: number, userId: number): void {
    this.db
      .prepare('DELETE FROM event_rsvps WHERE event_id = ? AND user_id = ?')
      .run(eventId, userId);
  }

  // -- payments ------------------------------------------------------------
  addPayment(p: Omit<PaymentRow, 'id' | 'createdAt'> & { payload?: string }): number {
    const info = this.db
      .prepare(
        `INSERT INTO payments (group_id, payer_user_id, amount_stars, charge_id,
           period_start_at, period_end_at, status, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        p.groupId,
        p.payerUserId,
        p.amountStars,
        p.chargeId,
        p.periodStartAt,
        p.periodEndAt,
        p.status,
        p.payload ?? '',
        new Date().toISOString(),
      );
    return Number(info.lastInsertRowid);
  }

  getPayment(id: number): PaymentRow | null {
    const row = this.db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as SqlRow | undefined;
    return row ? this.rowToPayment(row) : null;
  }

  getPaymentByChargeId(chargeId: string): PaymentRow | null {
    if (!chargeId) return null;
    const row = this.db.prepare('SELECT * FROM payments WHERE charge_id = ?').get(chargeId) as
      | SqlRow
      | undefined;
    return row ? this.rowToPayment(row) : null;
  }

  getPaymentByPayload(payload: string): PaymentRow | null {
    if (!payload) return null;
    const row = this.db.prepare('SELECT * FROM payments WHERE payload = ?').get(payload) as
      | SqlRow
      | undefined;
    return row ? this.rowToPayment(row) : null;
  }

  updatePayment(
    id: number,
    patch: Partial<Pick<PaymentRow, 'status' | 'periodStartAt' | 'periodEndAt' | 'chargeId'>>,
  ): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      status: patch.status,
      period_start_at: patch.periodStartAt,
      period_end_at: patch.periodEndAt,
      charge_id: patch.chargeId,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE payments SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  }

  listPaymentsByGroup(groupId: number): PaymentRow[] {
    const rows = this.db
      .prepare('SELECT * FROM payments WHERE group_id = ? ORDER BY created_at DESC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToPayment(r));
  }

  // -- jobs ----------------------------------------------------------------
  addJob(j: Omit<JobRow, 'id' | 'status' | 'attempts' | 'lastError'> & { meta?: string }): number {
    const info = this.db
      .prepare(
        `INSERT INTO jobs (kind, target_id, group_id, run_at, status, attempts, last_error, meta)
         VALUES (?, ?, ?, ?, 'pending', 0, NULL, ?)`,
      )
      .run(j.kind, j.targetId, j.groupId, j.runAt, j.meta ?? null);
    return Number(info.lastInsertRowid);
  }

  claimDueJobs(nowIso: string, limit: number): StoredJob[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM jobs WHERE status = 'pending' AND run_at <= ? ORDER BY run_at ASC LIMIT ?`,
      )
      .all(nowIso, limit) as SqlRow[];
    const jobs = rows.map((r) => this.rowToJob(r));
    // Atomic-ish claim for a single process: bump attempts so a second
    // concurrent pass in this process sees the same rows as claimed.
    for (const job of jobs) {
      this.db.prepare('UPDATE jobs SET attempts = attempts + 1 WHERE id = ?').run(job.id);
      job.attempts += 1;
    }
    return jobs;
  }

  markJobDone(id: number): void {
    this.db.prepare(`UPDATE jobs SET status = 'done' WHERE id = ?`).run(id);
  }

  markJobFailed(id: number, error: string): void {
    const row = this.db.prepare('SELECT attempts FROM jobs WHERE id = ?').get(id) as
      | SqlRow
      | undefined;
    const attempts = (row?.attempts as number | undefined) ?? 0;
    if (attempts >= 3) {
      this.db
        .prepare(`UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?`)
        .run(error, id);
    } else {
      this.db.prepare(`UPDATE jobs SET last_error = ? WHERE id = ?`).run(error, id);
    }
  }

  delayJob(id: number, runAt: string, error?: string): void {
    this.db
      .prepare(`UPDATE jobs SET run_at = ?, last_error = ? WHERE id = ? AND status = 'pending'`)
      .run(runAt, error ?? null, id);
  }

  cancelJobsForGroup(groupId: number): void {
    this.db
      .prepare(
        `UPDATE jobs SET status = 'failed', last_error = 'bot_removed'
         WHERE group_id = ? AND status = 'pending'`,
      )
      .run(groupId);
  }

  // -- tool messages -------------------------------------------------------
  setToolMessage(kind: string, toolId: number, chatId: number, messageId: number): void {
    this.db
      .prepare(
        `INSERT INTO tool_messages (kind, tool_id, chat_id, message_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(kind, tool_id) DO UPDATE SET chat_id = excluded.chat_id,
           message_id = excluded.message_id`,
      )
      .run(kind, toolId, chatId, messageId);
  }

  getToolMessage(kind: string, toolId: number): { chatId: number; messageId: number } | null {
    const row = this.db
      .prepare('SELECT chat_id, message_id FROM tool_messages WHERE kind = ? AND tool_id = ?')
      .get(kind, toolId) as SqlRow | undefined;
    return row ? { chatId: row.chat_id as number, messageId: row.message_id as number } : null;
  }

  // -- dashboard / reports ---------------------------------------------------
  getGroupTools(groupId: number): ToolSummary[] {
    const tools: ToolSummary[] = [];
    for (const g of this.listGiveawaysByGroup(groupId)) {
      tools.push({
        kind: 'giveaway',
        id: g.id,
        title: g.title,
        status: g.status,
        deadlineAt: g.deadlineAt,
        publicToken: g.publicToken,
      });
    }
    for (const p of this.listPollsByGroup(groupId)) {
      tools.push({
        kind: 'poll',
        id: p.id,
        title: p.question,
        status: p.closed ? 'closed' : 'active',
        deadlineAt: p.deadlineAt,
        publicToken: p.publicToken,
      });
    }
    for (const e of this.listEventsByGroup(groupId)) {
      tools.push({
        kind: 'event',
        id: e.id,
        title: e.title,
        status: e.cancelled ? 'cancelled' : 'active',
        deadlineAt: e.startsAt,
        publicToken: e.publicToken,
      });
    }
    return tools;
  }

  getActiveToolsCount(groupId: number): { giveaways: number; polls: number; events: number } {
    const now = new Date().toISOString();
    const giveaways = this.listGiveawaysByGroup(groupId).filter(
      (g) => g.status === 'active' && g.deadlineAt > now,
    ).length;
    const polls = this.listPollsByGroup(groupId).filter(
      (p) => !p.closed && p.deadlineAt > now,
    ).length;
    const events = this.listEventsByGroup(groupId).filter(
      (e) => !e.cancelled && e.startsAt > now,
    ).length;
    return { giveaways, polls, events };
  }

  getCumulativeQuizScores(groupId: number): Array<{ userId: number; firstName: string; points: number }> {
    const totals = new Map<number, { firstName: string; points: number }>();
    for (const poll of this.listPollsByGroup(groupId)) {
      if (poll.kind !== 'quiz' || !poll.closed || poll.correctOption === null) continue;
      for (const vote of this.listPollVotes(poll.id)) {
        const correct = vote.choices.length === 1 && vote.choices[0] === poll.correctOption;
        if (!correct) continue;
        const clamped = Math.max(0, Math.min(vote.answerMs, 30_000));
        const points = 100 + Math.round(50 * (1 - clamped / 30_000));
        const entry = this.db
          .prepare('SELECT first_name FROM users WHERE id = ?')
          .get(vote.userId) as SqlRow | undefined;
        const prev = totals.get(vote.userId) ?? {
          firstName: (entry?.first_name as string | undefined) ?? '',
          points: 0,
        };
        prev.points += points;
        totals.set(vote.userId, prev);
      }
    }
    return [...totals.entries()]
      .map(([userId, v]) => ({ userId, firstName: v.firstName, points: v.points }))
      .sort((a, b) => b.points - a.points);
  }

  // -- privacy ---------------------------------------------------------------
  deleteGroupData(groupId: number): void {
    const giveawayIds = this.listGiveawaysByGroup(groupId).map((g) => g.id);
    const pollIds = this.listPollsByGroup(groupId).map((p) => p.id);
    const eventIds = this.listEventsByGroup(groupId).map((e) => e.id);
    this.db.exec('BEGIN');
    try {
      for (const id of giveawayIds) {
        this.db.prepare('DELETE FROM giveaway_entries WHERE giveaway_id = ?').run(id);
      }
      for (const id of pollIds) {
        this.db.prepare('DELETE FROM poll_votes WHERE poll_id = ?').run(id);
      }
      for (const id of eventIds) {
        this.db.prepare('DELETE FROM event_rsvps WHERE event_id = ?').run(id);
      }
      this.db.prepare('DELETE FROM giveaways WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM polls WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM events WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM payments WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM jobs WHERE group_id = ?').run(groupId);
      this.db.prepare(`DELETE FROM tool_messages WHERE chat_id = ?`).run(groupId);
      this.db.prepare('DELETE FROM mod_settings WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM mod_warnings WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM mod_log WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM faq_rules WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM message_stats WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM scheduled_posts WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM memberships WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM invites WHERE group_id = ?').run(groupId);
      this.db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  deleteUserData(userId: number): void {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM giveaway_entries WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM poll_votes WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM event_rsvps WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
      // New tools: warnings against/by the user, log entries involving
      // them, rules/posts they created, their memberships/invites/stats.
      this.db
        .prepare('DELETE FROM mod_warnings WHERE user_id = ? OR warned_by = ?')
        .run(userId, userId);
      this.db
        .prepare('DELETE FROM mod_log WHERE actor_user_id = ? OR target_user_id = ?')
        .run(userId, userId);
      this.db.prepare('DELETE FROM faq_rules WHERE created_by = ?').run(userId);
      this.db.prepare('DELETE FROM message_stats WHERE user_id = ?').run(userId);
      this.db.prepare('DELETE FROM scheduled_posts WHERE created_by = ?').run(userId);
      this.db.prepare('DELETE FROM memberships WHERE user_id = ?').run(userId);
      this.db
        .prepare('DELETE FROM invites WHERE inviter_user_id = ? OR invitee_user_id = ?')
        .run(userId, userId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  getUserDataSummary(userId: number): UserDataSummary {
    const count = (sql: string): number => {
      const row = this.db.prepare(sql).get(userId) as SqlRow | undefined;
      return (row?.c as number | undefined) ?? 0;
    };
    return {
      giveawayEntries: count('SELECT COUNT(*) AS c FROM giveaway_entries WHERE user_id = ?'),
      pollVotes: count('SELECT COUNT(*) AS c FROM poll_votes WHERE user_id = ?'),
      eventRsvps: count('SELECT COUNT(*) AS c FROM event_rsvps WHERE user_id = ?'),
      payments: count('SELECT COUNT(*) AS c FROM payments WHERE payer_user_id = ?'),
    };
  }

  // -- moderation / welcome / FAQ --------------------------------------------
  getModSettings(groupId: number): ModSettingsRow {
    const row = this.db
      .prepare('SELECT * FROM mod_settings WHERE group_id = ?')
      .get(groupId) as SqlRow | undefined;
    if (row) return this.rowToModSettings(row);
    const defaults = defaultModSettings(groupId);
    this.insertModSettings(defaults);
    return defaults;
  }

  private insertModSettings(s: ModSettingsRow): void {
    this.db
      .prepare(
        `INSERT INTO mod_settings (group_id, anti_spam_enabled, verify_new_members,
           new_member_grace_hours, restrict_links_new_members, flood_max_messages,
           flood_window_seconds, warn_threshold, warn_action, mute_minutes,
           banned_words, lockdown, welcome_enabled, welcome_text, rules_text,
           faq_enabled, paid_membership_enabled, membership_price_stars,
           membership_days, invite_contest_enabled, invite_contest_ends_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        s.groupId,
        s.antiSpamEnabled ? 1 : 0,
        s.verifyNewMembers ? 1 : 0,
        s.newMemberGraceHours,
        s.restrictLinksNewMembers ? 1 : 0,
        s.floodMaxMessages,
        s.floodWindowSeconds,
        s.warnThreshold,
        s.warnAction,
        s.muteMinutes,
        JSON.stringify(s.bannedWords),
        s.lockdown ? 1 : 0,
        s.welcomeEnabled ? 1 : 0,
        s.welcomeText,
        s.rulesText,
        s.faqEnabled ? 1 : 0,
        s.paidMembershipEnabled ? 1 : 0,
        s.membershipPriceStars,
        s.membershipDays,
        s.inviteContestEnabled ? 1 : 0,
        s.inviteContestEndsAt,
      );
  }

  updateModSettings(groupId: number, patch: Partial<ModSettingsRow>): ModSettingsRow {
    // Ensure the row exists so the update always applies to the defaults.
    this.getModSettings(groupId);
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      anti_spam_enabled: patch.antiSpamEnabled === undefined ? undefined : patch.antiSpamEnabled ? 1 : 0,
      verify_new_members: patch.verifyNewMembers === undefined ? undefined : patch.verifyNewMembers ? 1 : 0,
      new_member_grace_hours: patch.newMemberGraceHours,
      restrict_links_new_members:
        patch.restrictLinksNewMembers === undefined ? undefined : patch.restrictLinksNewMembers ? 1 : 0,
      flood_max_messages: patch.floodMaxMessages,
      flood_window_seconds: patch.floodWindowSeconds,
      warn_threshold: patch.warnThreshold,
      warn_action: patch.warnAction,
      mute_minutes: patch.muteMinutes,
      banned_words: patch.bannedWords === undefined ? undefined : JSON.stringify(patch.bannedWords),
      lockdown: patch.lockdown === undefined ? undefined : patch.lockdown ? 1 : 0,
      welcome_enabled: patch.welcomeEnabled === undefined ? undefined : patch.welcomeEnabled ? 1 : 0,
      welcome_text: patch.welcomeText,
      rules_text: patch.rulesText,
      faq_enabled: patch.faqEnabled === undefined ? undefined : patch.faqEnabled ? 1 : 0,
      paid_membership_enabled:
        patch.paidMembershipEnabled === undefined ? undefined : patch.paidMembershipEnabled ? 1 : 0,
      membership_price_stars: patch.membershipPriceStars,
      membership_days: patch.membershipDays,
      invite_contest_enabled:
        patch.inviteContestEnabled === undefined ? undefined : patch.inviteContestEnabled ? 1 : 0,
      invite_contest_ends_at: patch.inviteContestEndsAt,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length > 0) {
      this.db.prepare(`UPDATE mod_settings SET ${sets.join(', ')} WHERE group_id = ?`).run(...values, groupId);
    }
    const updated = this.db
      .prepare('SELECT * FROM mod_settings WHERE group_id = ?')
      .get(groupId) as SqlRow | undefined;
    if (!updated) throw new Error('mod_settings row just created but not found');
    return this.rowToModSettings(updated);
  }

  addModWarning(w: Omit<ModWarningRow, 'id' | 'createdAt'>): number {
    const info = this.db
      .prepare(
        `INSERT INTO mod_warnings (group_id, user_id, reason, action, warned_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(w.groupId, w.userId, w.reason, w.action, w.warnedBy, new Date().toISOString());
    return Number(info.lastInsertRowid);
  }

  listModWarnings(groupId: number, limit: number): ModWarningRow[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM mod_warnings WHERE group_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      )
      .all(groupId, limit) as SqlRow[];
    return rows.map((r) => this.rowToModWarning(r));
  }

  countWarnings(groupId: number, userId: number): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS c FROM mod_warnings WHERE group_id = ? AND user_id = ?')
      .get(groupId, userId) as SqlRow | undefined;
    return (row?.c as number | undefined) ?? 0;
  }

  addModLog(e: Omit<ModLogRow, 'id' | 'createdAt'>): void {
    this.db
      .prepare(
        `INSERT INTO mod_log (group_id, actor_user_id, action, target_user_id, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(e.groupId, e.actorUserId, e.action, e.targetUserId, e.detail, new Date().toISOString());
  }

  listModLog(groupId: number, limit: number): ModLogRow[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM mod_log WHERE group_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
      )
      .all(groupId, limit) as SqlRow[];
    return rows.map((r) => this.rowToModLog(r));
  }

  createFaqRule(r: Omit<FaqRuleRow, 'id' | 'createdAt'>): number {
    const info = this.db
      .prepare(
        `INSERT INTO faq_rules (group_id, keywords, reply, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(r.groupId, JSON.stringify(r.keywords), r.reply, r.createdBy, new Date().toISOString());
    return Number(info.lastInsertRowid);
  }

  listFaqRules(groupId: number): FaqRuleRow[] {
    const rows = this.db
      .prepare('SELECT * FROM faq_rules WHERE group_id = ? ORDER BY created_at ASC, id ASC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToFaqRule(r));
  }

  deleteFaqRule(id: number): void {
    this.db.prepare('DELETE FROM faq_rules WHERE id = ?').run(id);
  }

  // -- analytics ---------------------------------------------------------------
  incrementMessageCount(groupId: number, userId: number, day: string, hour?: number): void {
    const h = hour ?? new Date().getUTCHours();
    this.db
      .prepare(
        `INSERT INTO message_stats (group_id, user_id, day, hour, count)
         VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(group_id, user_id, day, hour) DO UPDATE SET count = count + 1`,
      )
      .run(groupId, userId, day, h);
  }

  getMessagesPerDay(groupId: number, days: number): Array<{ day: string; count: number }> {
    const start = windowStartDay(days);
    const rows = this.db
      .prepare(
        `SELECT day, SUM(count) AS c FROM message_stats
         WHERE group_id = ? AND day >= ? GROUP BY day`,
      )
      .all(groupId, start) as SqlRow[];
    const byDay = new Map<string, number>();
    for (const row of rows) byDay.set(row.day as string, (row.c as number) ?? 0);
    return windowDays(days).map((day) => ({ day, count: byDay.get(day) ?? 0 }));
  }

  getTopMembers(
    groupId: number,
    days: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }> {
    const start = windowStartDay(days);
    const rows = this.db
      .prepare(
        `SELECT user_id, SUM(count) AS c FROM message_stats
         WHERE group_id = ? AND day >= ? GROUP BY user_id ORDER BY c DESC, user_id ASC LIMIT ?`,
      )
      .all(groupId, start, limit) as SqlRow[];
    return rows.map((row) => {
      const userId = row.user_id as number;
      const user = this.getUser(userId);
      return { userId, firstName: user?.firstName ?? '', count: (row.c as number) ?? 0 };
    });
  }

  getBusyHours(groupId: number, days: number): Array<{ hour: number; count: number }> {
    const start = windowStartDay(days);
    const rows = this.db
      .prepare(
        `SELECT hour, SUM(count) AS c FROM message_stats
         WHERE group_id = ? AND day >= ? GROUP BY hour`,
      )
      .all(groupId, start) as SqlRow[];
    const byHour = new Map<number, number>();
    for (const row of rows) byHour.set(row.hour as number, (row.c as number) ?? 0);
    return Array.from({ length: 24 }, (_, hour) => ({ hour, count: byHour.get(hour) ?? 0 }));
  }

  getInactiveMembers(
    groupId: number,
    days: number,
  ): Array<{ userId: number; firstName: string; lastActiveAt: string }> {
    const start = windowStartDay(days);
    // Members active in the window (sent at least one message).
    const activeRows = this.db
      .prepare(
        `SELECT DISTINCT user_id FROM message_stats WHERE group_id = ? AND day >= ?`,
      )
      .all(groupId, start) as SqlRow[];
    const active = new Set<number>(activeRows.map((r) => r.user_id as number));
    // Roster approximation: everyone known to this group, with their
    // latest known activity timestamp. No group member roster exists
    // (getChatMember is per-user), so members who never interacted with
    // any tool or message are invisible here — see CONTRACT.md.
    const lastActive = new Map<number, string>();
    const firstNames = new Map<number, string>();
    const note = (userId: number, at: string, firstName?: string): void => {
      const prev = lastActive.get(userId);
      if (!prev || at > prev) lastActive.set(userId, at);
      if (firstName && !firstNames.has(userId)) firstNames.set(userId, firstName);
    };
    const msgRows = this.db
      .prepare(
        `SELECT user_id, MAX(day) AS last_day FROM message_stats WHERE group_id = ? GROUP BY user_id`,
      )
      .all(groupId) as SqlRow[];
    for (const row of msgRows) {
      note(row.user_id as number, dayEndIso(row.last_day as string));
    }
    for (const g of this.listGiveawaysByGroup(groupId)) {
      for (const e of this.listGiveawayEntries(g.id)) {
        note(e.userId, e.enteredAt, e.firstName);
      }
    }
    for (const p of this.listPollsByGroup(groupId)) {
      for (const v of this.listPollVotes(p.id)) {
        const user = this.getUser(v.userId);
        note(v.userId, v.votedAt, user?.firstName);
      }
    }
    for (const e of this.listEventsByGroup(groupId)) {
      for (const r of this.listEventRsvps(e.id)) {
        note(r.userId, r.updatedAt, r.firstName);
      }
    }
    const out: Array<{ userId: number; firstName: string; lastActiveAt: string }> = [];
    for (const [userId, lastActiveAt] of lastActive) {
      if (active.has(userId)) continue;
      const user = this.getUser(userId);
      // lastActiveAt is group-scoped activity only (messages /
      // participation). users.lastSeenAt is Mini-App-wide and would make
      // a silent member look active, so it is NOT merged in here.
      out.push({
        userId,
        firstName: firstNames.get(userId) ?? user?.firstName ?? '',
        lastActiveAt,
      });
    }
    out.sort((a, b) => (a.lastActiveAt < b.lastActiveAt ? -1 : 1));
    return out;
  }

  // -- scheduled posts ---------------------------------------------------------
  createScheduledPost(
    p: Omit<ScheduledPostRow, 'id' | 'createdAt' | 'status' | 'sentMessageId'>,
  ): number {
    const info = this.db
      .prepare(
        `INSERT INTO scheduled_posts (group_id, text, send_at, pin, status, created_by, created_at, sent_message_id)
         VALUES (?, ?, ?, ?, 'pending', ?, ?, NULL)`,
      )
      .run(p.groupId, p.text, p.sendAt, p.pin ? 1 : 0, p.createdBy, new Date().toISOString());
    return Number(info.lastInsertRowid);
  }

  listScheduledPosts(groupId: number): ScheduledPostRow[] {
    const rows = this.db
      .prepare('SELECT * FROM scheduled_posts WHERE group_id = ? ORDER BY send_at ASC, id ASC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToScheduledPost(r));
  }

  getScheduledPost(id: number): ScheduledPostRow | null {
    const row = this.db.prepare('SELECT * FROM scheduled_posts WHERE id = ?').get(id) as
      | SqlRow
      | undefined;
    return row ? this.rowToScheduledPost(row) : null;
  }

  updateScheduledPost(
    id: number,
    patch: Partial<Pick<ScheduledPostRow, 'status' | 'sentMessageId'>>,
  ): void {
    const sets: string[] = [];
    const values: Array<string | number | null> = [];
    const map: Record<string, string | number | null | undefined> = {
      status: patch.status,
      sent_message_id: patch.sentMessageId,
    };
    for (const [col, value] of Object.entries(map)) {
      if (value !== undefined) {
        sets.push(`${col} = ?`);
        values.push(value);
      }
    }
    if (sets.length === 0) return;
    this.db.prepare(`UPDATE scheduled_posts SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
  }

  // -- paid membership / invites -------------------------------------------------
  upsertMembership(m: MembershipRow): void {
    this.db
      .prepare(
        `INSERT INTO memberships (group_id, user_id, expires_at, charge_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(group_id, user_id) DO UPDATE SET expires_at = excluded.expires_at,
           charge_id = excluded.charge_id, status = excluded.status,
           created_at = excluded.created_at`,
      )
      .run(m.groupId, m.userId, m.expiresAt, m.chargeId, m.status, m.createdAt);
  }

  getMembership(groupId: number, userId: number): MembershipRow | null {
    const row = this.db
      .prepare('SELECT * FROM memberships WHERE group_id = ? AND user_id = ?')
      .get(groupId, userId) as SqlRow | undefined;
    return row ? this.rowToMembership(row) : null;
  }

  listMemberships(groupId: number): MembershipRow[] {
    const rows = this.db
      .prepare('SELECT * FROM memberships WHERE group_id = ? ORDER BY created_at DESC, user_id ASC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToMembership(r));
  }

  recordInvite(
    groupId: number,
    inviterUserId: number,
    inviteeUserId: number,
    joinedAt: string,
  ): void {
    // UNIQUE(group_id, invitee_user_id): a second record for the same
    // invitee is a no-op — the first inviter keeps the credit.
    this.db
      .prepare(
        `INSERT OR IGNORE INTO invites (group_id, inviter_user_id, invitee_user_id, joined_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(groupId, inviterUserId, inviteeUserId, joinedAt);
  }

  getInviteLeaderboard(
    groupId: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT inviter_user_id AS user_id, COUNT(*) AS c FROM invites
         WHERE group_id = ? GROUP BY inviter_user_id ORDER BY c DESC, user_id ASC LIMIT ?`,
      )
      .all(groupId, limit) as SqlRow[];
    return rows.map((row) => {
      const userId = row.user_id as number;
      const user = this.getUser(userId);
      return { userId, firstName: user?.firstName ?? '', count: (row.c as number) ?? 0 };
    });
  }

  listInvites(groupId: number): InviteRow[] {
    const rows = this.db
      .prepare('SELECT * FROM invites WHERE group_id = ? ORDER BY joined_at ASC, id ASC')
      .all(groupId) as SqlRow[];
    return rows.map((r) => this.rowToInvite(r));
  }

  close(): void {
    this.db.close();
  }

  // -- row mappers -----------------------------------------------------------
  private rowToUser(row: SqlRow): UserRow {
    return {
      id: row.id as number,
      firstName: row.first_name as string,
      username: (row.username as string | null) ?? null,
      language: (row.language as LanguageCode | undefined) ?? 'en',
      lastSeenAt: row.last_seen_at as string,
    };
  }

  private rowToGroup(row: SqlRow): GroupRow {
    return {
      id: row.id as number,
      title: row.title as string,
      defaultLanguage: (row.default_language as LanguageCode | undefined) ?? 'en',
      timezone: row.timezone as string,
      plan: (row.plan as GroupRow['plan']) ?? 'free',
      subscriptionEndsAt: (row.subscription_ends_at as string | null) ?? null,
      trialEndsAt: (row.trial_ends_at as string | null) ?? null,
      status: (row.status as GroupRow['status']) ?? 'active',
      createdAt: row.created_at as string,
    };
  }

  private rowToGiveaway(row: SqlRow): GiveawayRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      title: row.title as string,
      description: row.description as string,
      winnerCount: row.winner_count as number,
      reserveCount: row.reserve_count as number,
      deadlineAt: row.deadline_at as string,
      requiredChannels: parseJsonArray<string>(row.required_channels),
      minMembershipDays: row.min_membership_days as number,
      excludeRecentWinners: bool(row.exclude_recent_winners),
      seedCommitment: row.seed_commitment as string,
      seed: row.seed as string,
      status: row.status as GiveawayRow['status'],
      winnerIds: parseJsonArray<number>(row.winner_ids),
      reserveIds: parseJsonArray<number>(row.reserve_ids),
      drawnAt: (row.drawn_at as string | null) ?? null,
      listHash: (row.list_hash as string | null) ?? null,
      publicToken: row.public_token as string,
      cancelReason: (row.cancel_reason as string | null) ?? null,
      createdBy: row.created_by as number,
      createdAt: row.created_at as string,
    };
  }

  private rowToGiveawayEntry(row: SqlRow): GiveawayEntryRow {
    return {
      giveawayId: row.giveaway_id as number,
      userId: row.user_id as number,
      firstName: row.first_name as string,
      username: (row.username as string | null) ?? null,
      enteredAt: row.entered_at as string,
      status: row.status as GiveawayEntryRow['status'],
      ineligibleReason: (row.ineligible_reason as string | null) ?? null,
      claimedAt: (row.claimed_at as string | null) ?? null,
      prizeRole: (row.prize_role as GiveawayEntryRow['prizeRole']) ?? null,
    };
  }

  private rowToPoll(row: SqlRow): PollRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      kind: row.kind as PollRow['kind'],
      question: row.question as string,
      options: parseJsonArray<string>(row.options),
      maxChoices: row.max_choices as number,
      correctOption: row.correct_option === null ? null : (row.correct_option as number),
      explanation: row.explanation as string,
      anonymous: bool(row.anonymous),
      deadlineAt: row.deadline_at as string,
      closed: bool(row.closed),
      publicToken: row.public_token as string,
      createdBy: row.created_by as number,
      createdAt: row.created_at as string,
    };
  }

  private rowToPollVote(row: SqlRow): PollVoteRow {
    return {
      pollId: row.poll_id as number,
      userId: row.user_id as number,
      choices: parseJsonArray<number>(row.choices),
      answerMs: row.answer_ms as number,
      votedAt: row.voted_at as string,
    };
  }

  private rowToEvent(row: SqlRow): EventRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      title: row.title as string,
      description: row.description as string,
      startsAt: row.starts_at as string,
      location: row.location as string,
      link: row.link as string,
      capacity: row.capacity as number,
      cancelled: bool(row.cancelled),
      publicToken: row.public_token as string,
      createdBy: row.created_by as number,
      createdAt: row.created_at as string,
    };
  }

  private rowToEventRsvp(row: SqlRow): EventRsvpRow {
    return {
      eventId: row.event_id as number,
      userId: row.user_id as number,
      firstName: row.first_name as string,
      username: (row.username as string | null) ?? null,
      status: row.status as EventRsvpRow['status'],
      waitlistPosition: row.waitlist_position as number,
      updatedAt: row.updated_at as string,
    };
  }

  private rowToPayment(row: SqlRow): PaymentRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      payerUserId: row.payer_user_id as number,
      amountStars: row.amount_stars as number,
      chargeId: row.charge_id as string,
      periodStartAt: row.period_start_at as string,
      periodEndAt: row.period_end_at as string,
      status: row.status as PaymentRow['status'],
      createdAt: row.created_at as string,
    };
  }

  private rowToJob(row: SqlRow): StoredJob {
    return {
      id: row.id as number,
      kind: row.kind as JobRow['kind'],
      targetId: row.target_id as number,
      groupId: row.group_id as number,
      runAt: row.run_at as string,
      status: row.status as JobRow['status'],
      attempts: row.attempts as number,
      lastError: (row.last_error as string | null) ?? null,
      meta: (row.meta as string | null) ?? undefined,
    };
  }

  private rowToModSettings(row: SqlRow): ModSettingsRow {
    return {
      groupId: row.group_id as number,
      antiSpamEnabled: bool(row.anti_spam_enabled),
      verifyNewMembers: bool(row.verify_new_members),
      newMemberGraceHours: row.new_member_grace_hours as number,
      restrictLinksNewMembers: bool(row.restrict_links_new_members),
      floodMaxMessages: row.flood_max_messages as number,
      floodWindowSeconds: row.flood_window_seconds as number,
      warnThreshold: row.warn_threshold as number,
      warnAction: row.warn_action as ModSettingsRow['warnAction'],
      muteMinutes: row.mute_minutes as number,
      bannedWords: parseJsonArray<string>(row.banned_words),
      lockdown: bool(row.lockdown),
      welcomeEnabled: bool(row.welcome_enabled),
      welcomeText: row.welcome_text as string,
      rulesText: row.rules_text as string,
      faqEnabled: bool(row.faq_enabled),
      paidMembershipEnabled: bool(row.paid_membership_enabled),
      membershipPriceStars: row.membership_price_stars as number,
      membershipDays: row.membership_days as number,
      inviteContestEnabled: bool(row.invite_contest_enabled),
      inviteContestEndsAt: (row.invite_contest_ends_at as string | null) ?? null,
    };
  }

  private rowToModWarning(row: SqlRow): ModWarningRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      userId: row.user_id as number,
      reason: row.reason as string,
      action: (row.action as string | null) ?? null,
      warnedBy: row.warned_by as number,
      createdAt: row.created_at as string,
    };
  }

  private rowToModLog(row: SqlRow): ModLogRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      actorUserId: row.actor_user_id as number,
      action: row.action as string,
      targetUserId: row.target_user_id === null ? null : (row.target_user_id as number),
      detail: row.detail as string,
      createdAt: row.created_at as string,
    };
  }

  private rowToFaqRule(row: SqlRow): FaqRuleRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      keywords: parseJsonArray<string>(row.keywords),
      reply: row.reply as string,
      createdBy: row.created_by as number,
      createdAt: row.created_at as string,
    };
  }

  private rowToScheduledPost(row: SqlRow): ScheduledPostRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      text: row.text as string,
      sendAt: row.send_at as string,
      pin: bool(row.pin),
      status: row.status as ScheduledPostRow['status'],
      createdBy: row.created_by as number,
      createdAt: row.created_at as string,
      sentMessageId: row.sent_message_id === null ? null : (row.sent_message_id as number),
    };
  }

  private rowToMembership(row: SqlRow): MembershipRow {
    return {
      groupId: row.group_id as number,
      userId: row.user_id as number,
      expiresAt: row.expires_at as string,
      chargeId: row.charge_id as string,
      status: row.status as MembershipRow['status'],
      createdAt: row.created_at as string,
    };
  }

  private rowToInvite(row: SqlRow): InviteRow {
    return {
      id: row.id as number,
      groupId: row.group_id as number,
      inviterUserId: row.inviter_user_id as number,
      inviteeUserId: row.invitee_user_id as number,
      joinedAt: row.joined_at as string,
    };
  }
}

// ---------------------------------------------------------------------------
// JSON file backend (fallback when node:sqlite is unavailable)
// ---------------------------------------------------------------------------

interface JsonPayment extends PaymentRow {
  payload?: string;
}

interface JsonData {
  users: Record<string, UserRow>;
  groups: Record<string, GroupRow>;
  giveaways: GiveawayRow[];
  giveawayEntries: GiveawayEntryRow[];
  polls: PollRow[];
  pollVotes: PollVoteRow[];
  events: EventRow[];
  eventRsvps: EventRsvpRow[];
  payments: JsonPayment[];
  jobs: StoredJob[];
  toolMessages: Record<string, { chatId: number; messageId: number }>;
  nextGiveawayId: number;
  nextPollId: number;
  nextEventId: number;
  nextPaymentId: number;
  nextJobId: number;
  // -- new tools (Dec 2026) ------------------------------------------------
  modSettings: Record<string, ModSettingsRow>;
  modWarnings: ModWarningRow[];
  modLog: ModLogRow[];
  faqRules: FaqRuleRow[];
  messageStats: Array<{ groupId: number; userId: number; day: string; hour: number; count: number }>;
  scheduledPosts: ScheduledPostRow[];
  memberships: MembershipRow[];
  invites: InviteRow[];
  nextModWarningId: number;
  nextModLogId: number;
  nextFaqRuleId: number;
  nextScheduledPostId: number;
  nextInviteId: number;
}

function emptyJsonData(): JsonData {
  return {
    users: {},
    groups: {},
    giveaways: [],
    giveawayEntries: [],
    polls: [],
    pollVotes: [],
    events: [],
    eventRsvps: [],
    payments: [],
    jobs: [],
    toolMessages: {},
    nextGiveawayId: 1,
    nextPollId: 1,
    nextEventId: 1,
    nextPaymentId: 1,
    nextJobId: 1,
    modSettings: {},
    modWarnings: [],
    modLog: [],
    faqRules: [],
    messageStats: [],
    scheduledPosts: [],
    memberships: [],
    invites: [],
    nextModWarningId: 1,
    nextModLogId: 1,
    nextFaqRuleId: 1,
    nextScheduledPostId: 1,
    nextInviteId: 1,
  };
}

/** JSON fallback backend. Exported so tests can exercise it directly
 * (createStore picks SQLite whenever node:sqlite loads). */
export class JsonStore implements Store {
  private file: string;
  private data: JsonData;

  constructor(file: string) {
    this.file = file;
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<JsonData>;
      this.data = { ...emptyJsonData(), ...parsed };
    } else {
      this.data = emptyJsonData();
      this.flush();
    }
  }

  private flush(): void {
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
  }

  upsertUser(user: { id: number; firstName: string; username?: string | null; language?: LanguageCode }): void {
    const prev = this.data.users[String(user.id)];
    this.data.users[String(user.id)] = {
      id: user.id,
      firstName: user.firstName,
      username: user.username ?? null,
      language: user.language ?? prev?.language ?? 'en',
      lastSeenAt: new Date().toISOString(),
    };
    this.flush();
  }

  getUser(id: number): UserRow | null {
    return this.data.users[String(id)] ?? null;
  }

  upsertGroup(group: GroupRow): void {
    this.data.groups[String(group.id)] = { ...group };
    this.flush();
  }

  getGroup(id: number): GroupRow | null {
    return this.data.groups[String(id)] ?? null;
  }

  listGroups(): GroupRow[] {
    return Object.values(this.data.groups).sort((a, b) =>
      a.title.localeCompare(b.title),
    );
  }

  updateGroup(id: number, patch: Parameters<Store['updateGroup']>[1]): void {
    const g = this.data.groups[String(id)];
    if (!g) return;
    this.data.groups[String(id)] = { ...g, ...patch };
    this.flush();
  }

  createGiveaway(g: Omit<GiveawayRow, 'id'>): number {
    const id = this.data.nextGiveawayId++;
    this.data.giveaways.push({ ...g, id });
    this.flush();
    return id;
  }

  getGiveaway(id: number): GiveawayRow | null {
    return this.data.giveaways.find((g) => g.id === id) ?? null;
  }

  getGiveawayByToken(token: string): GiveawayRow | null {
    return this.data.giveaways.find((g) => g.publicToken === token) ?? null;
  }

  listGiveawaysByGroup(groupId: number): GiveawayRow[] {
    return this.data.giveaways
      .filter((g) => g.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  updateGiveaway(id: number, patch: Parameters<Store['updateGiveaway']>[1]): void {
    const g = this.data.giveaways.find((x) => x.id === id);
    if (g) Object.assign(g, patch);
    this.flush();
  }

  addGiveawayEntry(e: GiveawayEntryRow): void {
    this.data.giveawayEntries.push({ ...e });
    this.flush();
  }

  getGiveawayEntry(giveawayId: number, userId: number): GiveawayEntryRow | null {
    return (
      this.data.giveawayEntries.find((e) => e.giveawayId === giveawayId && e.userId === userId) ??
      null
    );
  }

  listGiveawayEntries(giveawayId: number): GiveawayEntryRow[] {
    return this.data.giveawayEntries
      .filter((e) => e.giveawayId === giveawayId)
      .sort((a, b) => (a.enteredAt < b.enteredAt ? -1 : 1));
  }

  updateGiveawayEntry(
    giveawayId: number,
    userId: number,
    patch: Parameters<Store['updateGiveawayEntry']>[2],
  ): void {
    const e = this.data.giveawayEntries.find((x) => x.giveawayId === giveawayId && x.userId === userId);
    if (e) Object.assign(e, patch);
    this.flush();
  }

  getRecentWinnerIds(groupId: number, sinceIso: string): number[] {
    const ids = new Set<number>();
    for (const g of this.data.giveaways) {
      if (g.groupId !== groupId || g.status !== 'drawn' || !g.drawnAt || g.drawnAt < sinceIso) continue;
      for (const id of g.winnerIds) ids.add(id);
    }
    return [...ids];
  }

  createPoll(p: Omit<PollRow, 'id'>): number {
    const id = this.data.nextPollId++;
    this.data.polls.push({ ...p, id });
    this.flush();
    return id;
  }

  getPoll(id: number): PollRow | null {
    return this.data.polls.find((p) => p.id === id) ?? null;
  }

  getPollByToken(token: string): PollRow | null {
    return this.data.polls.find((p) => p.publicToken === token) ?? null;
  }

  listPollsByGroup(groupId: number): PollRow[] {
    return this.data.polls
      .filter((p) => p.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  updatePoll(id: number, patch: Partial<Pick<PollRow, 'closed'>>): void {
    const p = this.data.polls.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    this.flush();
  }

  upsertPollVote(v: PollVoteRow): void {
    const existing = this.data.pollVotes.find((x) => x.pollId === v.pollId && x.userId === v.userId);
    if (existing) Object.assign(existing, v);
    else this.data.pollVotes.push({ ...v });
    this.flush();
  }

  getPollVote(pollId: number, userId: number): PollVoteRow | null {
    return this.data.pollVotes.find((v) => v.pollId === pollId && v.userId === userId) ?? null;
  }

  listPollVotes(pollId: number): PollVoteRow[] {
    return this.data.pollVotes
      .filter((v) => v.pollId === pollId)
      .sort((a, b) => (a.votedAt < b.votedAt ? -1 : 1));
  }

  createEvent(e: Omit<EventRow, 'id'>): number {
    const id = this.data.nextEventId++;
    this.data.events.push({ ...e, id });
    this.flush();
    return id;
  }

  getEvent(id: number): EventRow | null {
    return this.data.events.find((e) => e.id === id) ?? null;
  }

  getEventByToken(token: string): EventRow | null {
    return this.data.events.find((e) => e.publicToken === token) ?? null;
  }

  listEventsByGroup(groupId: number): EventRow[] {
    return this.data.events
      .filter((e) => e.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  updateEvent(id: number, patch: Partial<Pick<EventRow, 'cancelled'>>): void {
    const e = this.data.events.find((x) => x.id === id);
    if (e) Object.assign(e, patch);
    this.flush();
  }

  upsertEventRsvp(r: EventRsvpRow): void {
    const existing = this.data.eventRsvps.find((x) => x.eventId === r.eventId && x.userId === r.userId);
    if (existing) Object.assign(existing, r);
    else this.data.eventRsvps.push({ ...r });
    this.flush();
  }

  getEventRsvp(eventId: number, userId: number): EventRsvpRow | null {
    return this.data.eventRsvps.find((r) => r.eventId === eventId && r.userId === userId) ?? null;
  }

  listEventRsvps(eventId: number): EventRsvpRow[] {
    return this.data.eventRsvps
      .filter((r) => r.eventId === eventId)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : 1));
  }

  deleteEventRsvp(eventId: number, userId: number): void {
    this.data.eventRsvps = this.data.eventRsvps.filter(
      (r) => !(r.eventId === eventId && r.userId === userId),
    );
    this.flush();
  }

  addPayment(p: Omit<PaymentRow, 'id' | 'createdAt'> & { payload?: string }): number {
    const id = this.data.nextPaymentId++;
    const { payload, ...rest } = p;
    this.data.payments.push({ ...rest, id, payload, createdAt: new Date().toISOString() });
    this.flush();
    return id;
  }

  getPayment(id: number): PaymentRow | null {
    return this.data.payments.find((p) => p.id === id) ?? null;
  }

  getPaymentByChargeId(chargeId: string): PaymentRow | null {
    if (!chargeId) return null;
    return this.data.payments.find((p) => p.chargeId === chargeId) ?? null;
  }

  getPaymentByPayload(payload: string): PaymentRow | null {
    if (!payload) return null;
    return this.data.payments.find((p) => p.payload === payload) ?? null;
  }

  updatePayment(
    id: number,
    patch: Partial<Pick<PaymentRow, 'status' | 'periodStartAt' | 'periodEndAt' | 'chargeId'>>,
  ): void {
    const p = this.data.payments.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    this.flush();
  }

  listPaymentsByGroup(groupId: number): PaymentRow[] {
    return this.data.payments
      .filter((p) => p.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  addJob(j: Omit<JobRow, 'id' | 'status' | 'attempts' | 'lastError'> & { meta?: string }): number {
    const id = this.data.nextJobId++;
    this.data.jobs.push({
      id,
      kind: j.kind,
      targetId: j.targetId,
      groupId: j.groupId,
      runAt: j.runAt,
      status: 'pending',
      attempts: 0,
      lastError: null,
      meta: j.meta,
    });
    this.flush();
    return id;
  }

  claimDueJobs(nowIso: string, limit: number): StoredJob[] {
    const due = this.data.jobs
      .filter((j) => j.status === 'pending' && j.runAt <= nowIso)
      .sort((a, b) => (a.runAt < b.runAt ? -1 : 1))
      .slice(0, limit);
    for (const job of due) job.attempts += 1;
    this.flush();
    return due.map((j) => ({ ...j }));
  }

  markJobDone(id: number): void {
    const j = this.data.jobs.find((x) => x.id === id);
    if (j) j.status = 'done';
    this.flush();
  }

  markJobFailed(id: number, error: string): void {
    const j = this.data.jobs.find((x) => x.id === id);
    if (!j) return;
    j.lastError = error;
    if (j.attempts >= 3) j.status = 'failed';
    this.flush();
  }

  delayJob(id: number, runAt: string, error?: string): void {
    const j = this.data.jobs.find((x) => x.id === id);
    if (j && j.status === 'pending') {
      j.runAt = runAt;
      j.lastError = error ?? null;
    }
    this.flush();
  }

  cancelJobsForGroup(groupId: number): void {
    for (const j of this.data.jobs) {
      if (j.groupId === groupId && j.status === 'pending') {
        j.status = 'failed';
        j.lastError = 'bot_removed';
      }
    }
    this.flush();
  }

  setToolMessage(kind: string, toolId: number, chatId: number, messageId: number): void {
    this.data.toolMessages[`${kind}:${toolId}`] = { chatId, messageId };
    this.flush();
  }

  getToolMessage(kind: string, toolId: number): { chatId: number; messageId: number } | null {
    return this.data.toolMessages[`${kind}:${toolId}`] ?? null;
  }

  getGroupTools(groupId: number): ToolSummary[] {
    const tools: ToolSummary[] = [];
    for (const g of this.listGiveawaysByGroup(groupId)) {
      tools.push({ kind: 'giveaway', id: g.id, title: g.title, status: g.status, deadlineAt: g.deadlineAt, publicToken: g.publicToken });
    }
    for (const p of this.listPollsByGroup(groupId)) {
      tools.push({ kind: 'poll', id: p.id, title: p.question, status: p.closed ? 'closed' : 'active', deadlineAt: p.deadlineAt, publicToken: p.publicToken });
    }
    for (const e of this.listEventsByGroup(groupId)) {
      tools.push({ kind: 'event', id: e.id, title: e.title, status: e.cancelled ? 'cancelled' : 'active', deadlineAt: e.startsAt, publicToken: e.publicToken });
    }
    return tools;
  }

  getActiveToolsCount(groupId: number): { giveaways: number; polls: number; events: number } {
    const now = new Date().toISOString();
    return {
      giveaways: this.listGiveawaysByGroup(groupId).filter((g) => g.status === 'active' && g.deadlineAt > now).length,
      polls: this.listPollsByGroup(groupId).filter((p) => !p.closed && p.deadlineAt > now).length,
      events: this.listEventsByGroup(groupId).filter((e) => !e.cancelled && e.startsAt > now).length,
    };
  }

  getCumulativeQuizScores(groupId: number): Array<{ userId: number; firstName: string; points: number }> {
    const totals = new Map<number, { firstName: string; points: number }>();
    for (const poll of this.listPollsByGroup(groupId)) {
      if (poll.kind !== 'quiz' || !poll.closed || poll.correctOption === null) continue;
      for (const vote of this.listPollVotes(poll.id)) {
        if (vote.choices.length !== 1 || vote.choices[0] !== poll.correctOption) continue;
        const clamped = Math.max(0, Math.min(vote.answerMs, 30_000));
        const points = 100 + Math.round(50 * (1 - clamped / 30_000));
        const user = this.data.users[String(vote.userId)];
        const prev = totals.get(vote.userId) ?? { firstName: user?.firstName ?? '', points: 0 };
        prev.points += points;
        totals.set(vote.userId, prev);
      }
    }
    return [...totals.entries()]
      .map(([userId, v]) => ({ userId, firstName: v.firstName, points: v.points }))
      .sort((a, b) => b.points - a.points);
  }

  deleteGroupData(groupId: number): void {
    const giveawayIds = new Set(this.listGiveawaysByGroup(groupId).map((g) => g.id));
    const pollIds = new Set(this.listPollsByGroup(groupId).map((p) => p.id));
    const eventIds = new Set(this.listEventsByGroup(groupId).map((e) => e.id));
    this.data.giveawayEntries = this.data.giveawayEntries.filter((e) => !giveawayIds.has(e.giveawayId));
    this.data.pollVotes = this.data.pollVotes.filter((v) => !pollIds.has(v.pollId));
    this.data.eventRsvps = this.data.eventRsvps.filter((r) => !eventIds.has(r.eventId));
    this.data.giveaways = this.data.giveaways.filter((g) => g.groupId !== groupId);
    this.data.polls = this.data.polls.filter((p) => p.groupId !== groupId);
    this.data.events = this.data.events.filter((e) => e.groupId !== groupId);
    this.data.payments = this.data.payments.filter((p) => p.groupId !== groupId);
    this.data.jobs = this.data.jobs.filter((j) => j.groupId !== groupId);
    for (const key of Object.keys(this.data.toolMessages)) {
      if (this.data.toolMessages[key].chatId === groupId) delete this.data.toolMessages[key];
    }
    delete this.data.groups[String(groupId)];
    delete this.data.modSettings[String(groupId)];
    this.data.modWarnings = this.data.modWarnings.filter((w) => w.groupId !== groupId);
    this.data.modLog = this.data.modLog.filter((e) => e.groupId !== groupId);
    this.data.faqRules = this.data.faqRules.filter((r) => r.groupId !== groupId);
    this.data.messageStats = this.data.messageStats.filter((s) => s.groupId !== groupId);
    this.data.scheduledPosts = this.data.scheduledPosts.filter((p) => p.groupId !== groupId);
    this.data.memberships = this.data.memberships.filter((m) => m.groupId !== groupId);
    this.data.invites = this.data.invites.filter((i) => i.groupId !== groupId);
    this.flush();
  }

  deleteUserData(userId: number): void {
    this.data.giveawayEntries = this.data.giveawayEntries.filter((e) => e.userId !== userId);
    this.data.pollVotes = this.data.pollVotes.filter((v) => v.userId !== userId);
    this.data.eventRsvps = this.data.eventRsvps.filter((r) => r.userId !== userId);
    delete this.data.users[String(userId)];
    this.data.modWarnings = this.data.modWarnings.filter(
      (w) => w.userId !== userId && w.warnedBy !== userId,
    );
    this.data.modLog = this.data.modLog.filter(
      (e) => e.actorUserId !== userId && e.targetUserId !== userId,
    );
    this.data.faqRules = this.data.faqRules.filter((r) => r.createdBy !== userId);
    this.data.messageStats = this.data.messageStats.filter((s) => s.userId !== userId);
    this.data.scheduledPosts = this.data.scheduledPosts.filter((p) => p.createdBy !== userId);
    this.data.memberships = this.data.memberships.filter((m) => m.userId !== userId);
    this.data.invites = this.data.invites.filter(
      (i) => i.inviterUserId !== userId && i.inviteeUserId !== userId,
    );
    this.flush();
  }

  getUserDataSummary(userId: number): UserDataSummary {
    return {
      giveawayEntries: this.data.giveawayEntries.filter((e) => e.userId === userId).length,
      pollVotes: this.data.pollVotes.filter((v) => v.userId === userId).length,
      eventRsvps: this.data.eventRsvps.filter((r) => r.userId === userId).length,
      payments: this.data.payments.filter((p) => p.payerUserId === userId).length,
    };
  }

  // -- moderation / welcome / FAQ --------------------------------------------
  getModSettings(groupId: number): ModSettingsRow {
    const existing = this.data.modSettings[String(groupId)];
    if (existing) return { ...existing, bannedWords: [...existing.bannedWords] };
    const defaults = defaultModSettings(groupId);
    this.data.modSettings[String(groupId)] = defaults;
    this.flush();
    return { ...defaults, bannedWords: [] };
  }

  updateModSettings(groupId: number, patch: Partial<ModSettingsRow>): ModSettingsRow {
    const current = this.getModSettings(groupId);
    const updated: ModSettingsRow = {
      ...current,
      ...patch,
      groupId,
      bannedWords:
        patch.bannedWords === undefined ? [...current.bannedWords] : [...patch.bannedWords],
    };
    this.data.modSettings[String(groupId)] = updated;
    this.flush();
    return { ...updated, bannedWords: [...updated.bannedWords] };
  }

  addModWarning(w: Omit<ModWarningRow, 'id' | 'createdAt'>): number {
    const id = this.data.nextModWarningId++;
    this.data.modWarnings.push({ ...w, id, createdAt: new Date().toISOString() });
    this.flush();
    return id;
  }

  listModWarnings(groupId: number, limit: number): ModWarningRow[] {
    return this.data.modWarnings
      .filter((w) => w.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1) || b.id - a.id)
      .slice(0, limit)
      .map((w) => ({ ...w }));
  }

  countWarnings(groupId: number, userId: number): number {
    return this.data.modWarnings.filter((w) => w.groupId === groupId && w.userId === userId).length;
  }

  addModLog(e: Omit<ModLogRow, 'id' | 'createdAt'>): void {
    const id = this.data.nextModLogId++;
    this.data.modLog.push({ ...e, id, createdAt: new Date().toISOString() });
    this.flush();
  }

  listModLog(groupId: number, limit: number): ModLogRow[] {
    return this.data.modLog
      .filter((e) => e.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1) || b.id - a.id)
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  createFaqRule(r: Omit<FaqRuleRow, 'id' | 'createdAt'>): number {
    const id = this.data.nextFaqRuleId++;
    this.data.faqRules.push({ ...r, keywords: [...r.keywords], id, createdAt: new Date().toISOString() });
    this.flush();
    return id;
  }

  listFaqRules(groupId: number): FaqRuleRow[] {
    return this.data.faqRules
      .filter((r) => r.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1) || a.id - b.id)
      .map((r) => ({ ...r, keywords: [...r.keywords] }));
  }

  deleteFaqRule(id: number): void {
    this.data.faqRules = this.data.faqRules.filter((r) => r.id !== id);
    this.flush();
  }

  // -- analytics ---------------------------------------------------------------
  incrementMessageCount(groupId: number, userId: number, day: string, hour?: number): void {
    const h = hour ?? new Date().getUTCHours();
    const existing = this.data.messageStats.find(
      (s) => s.groupId === groupId && s.userId === userId && s.day === day && s.hour === h,
    );
    if (existing) existing.count += 1;
    else this.data.messageStats.push({ groupId, userId, day, hour: h, count: 1 });
    this.flush();
  }

  getMessagesPerDay(groupId: number, days: number): Array<{ day: string; count: number }> {
    const start = windowStartDay(days);
    const byDay = new Map<string, number>();
    for (const s of this.data.messageStats) {
      if (s.groupId !== groupId || s.day < start) continue;
      byDay.set(s.day, (byDay.get(s.day) ?? 0) + s.count);
    }
    return windowDays(days).map((day) => ({ day, count: byDay.get(day) ?? 0 }));
  }

  getTopMembers(
    groupId: number,
    days: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }> {
    const start = windowStartDay(days);
    const totals = new Map<number, number>();
    for (const s of this.data.messageStats) {
      if (s.groupId !== groupId || s.day < start) continue;
      totals.set(s.userId, (totals.get(s.userId) ?? 0) + s.count);
    }
    return [...totals.entries()]
      .map(([userId, count]) => ({
        userId,
        firstName: this.data.users[String(userId)]?.firstName ?? '',
        count,
      }))
      .sort((a, b) => b.count - a.count || a.userId - b.userId)
      .slice(0, limit);
  }

  getBusyHours(groupId: number, days: number): Array<{ hour: number; count: number }> {
    const start = windowStartDay(days);
    const byHour = new Map<number, number>();
    for (const s of this.data.messageStats) {
      if (s.groupId !== groupId || s.day < start) continue;
      byHour.set(s.hour, (byHour.get(s.hour) ?? 0) + s.count);
    }
    return Array.from({ length: 24 }, (_, hour) => ({ hour, count: byHour.get(hour) ?? 0 }));
  }

  getInactiveMembers(
    groupId: number,
    days: number,
  ): Array<{ userId: number; firstName: string; lastActiveAt: string }> {
    const start = windowStartDay(days);
    const active = new Set<number>();
    for (const s of this.data.messageStats) {
      if (s.groupId === groupId && s.day >= start) active.add(s.userId);
    }
    // Same roster approximation as the SQLite backend (see above).
    const lastActive = new Map<number, string>();
    const firstNames = new Map<number, string>();
    const note = (userId: number, at: string, firstName?: string): void => {
      const prev = lastActive.get(userId);
      if (!prev || at > prev) lastActive.set(userId, at);
      if (firstName && !firstNames.has(userId)) firstNames.set(userId, firstName);
    };
    for (const s of this.data.messageStats) {
      if (s.groupId === groupId) note(s.userId, dayEndIso(s.day));
    }
    for (const g of this.listGiveawaysByGroup(groupId)) {
      for (const e of this.listGiveawayEntries(g.id)) note(e.userId, e.enteredAt, e.firstName);
    }
    for (const p of this.listPollsByGroup(groupId)) {
      for (const v of this.listPollVotes(p.id)) {
        note(v.userId, v.votedAt, this.data.users[String(v.userId)]?.firstName);
      }
    }
    for (const e of this.listEventsByGroup(groupId)) {
      for (const r of this.listEventRsvps(e.id)) note(r.userId, r.updatedAt, r.firstName);
    }
    const out: Array<{ userId: number; firstName: string; lastActiveAt: string }> = [];
    for (const [userId, lastActiveAt] of lastActive) {
      if (active.has(userId)) continue;
      const user = this.data.users[String(userId)];
      // lastActiveAt is group-scoped activity only (messages /
      // participation). users.lastSeenAt is Mini-App-wide and would make
      // a silent member look active, so it is NOT merged in here.
      out.push({
        userId,
        firstName: firstNames.get(userId) ?? user?.firstName ?? '',
        lastActiveAt,
      });
    }
    out.sort((a, b) => (a.lastActiveAt < b.lastActiveAt ? -1 : 1));
    return out;
  }

  // -- scheduled posts ---------------------------------------------------------
  createScheduledPost(
    p: Omit<ScheduledPostRow, 'id' | 'createdAt' | 'status' | 'sentMessageId'>,
  ): number {
    const id = this.data.nextScheduledPostId++;
    this.data.scheduledPosts.push({
      ...p,
      id,
      status: 'pending',
      createdAt: new Date().toISOString(),
      sentMessageId: null,
    });
    this.flush();
    return id;
  }

  listScheduledPosts(groupId: number): ScheduledPostRow[] {
    return this.data.scheduledPosts
      .filter((p) => p.groupId === groupId)
      .sort((a, b) => (a.sendAt < b.sendAt ? -1 : 1) || a.id - b.id)
      .map((p) => ({ ...p }));
  }

  getScheduledPost(id: number): ScheduledPostRow | null {
    const found = this.data.scheduledPosts.find((p) => p.id === id);
    return found ? { ...found } : null;
  }

  updateScheduledPost(
    id: number,
    patch: Partial<Pick<ScheduledPostRow, 'status' | 'sentMessageId'>>,
  ): void {
    const p = this.data.scheduledPosts.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    this.flush();
  }

  // -- paid membership / invites -------------------------------------------------
  upsertMembership(m: MembershipRow): void {
    const existing = this.data.memberships.find(
      (x) => x.groupId === m.groupId && x.userId === m.userId,
    );
    if (existing) Object.assign(existing, m);
    else this.data.memberships.push({ ...m });
    this.flush();
  }

  getMembership(groupId: number, userId: number): MembershipRow | null {
    const found = this.data.memberships.find((m) => m.groupId === groupId && m.userId === userId);
    return found ? { ...found } : null;
  }

  listMemberships(groupId: number): MembershipRow[] {
    return this.data.memberships
      .filter((m) => m.groupId === groupId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1) || a.userId - b.userId)
      .map((m) => ({ ...m }));
  }

  recordInvite(
    groupId: number,
    inviterUserId: number,
    inviteeUserId: number,
    joinedAt: string,
  ): void {
    const already = this.data.invites.some(
      (i) => i.groupId === groupId && i.inviteeUserId === inviteeUserId,
    );
    if (already) return; // no-op: the first inviter keeps the credit
    const id = this.data.nextInviteId++;
    this.data.invites.push({ id, groupId, inviterUserId, inviteeUserId, joinedAt });
    this.flush();
  }

  getInviteLeaderboard(
    groupId: number,
    limit: number,
  ): Array<{ userId: number; firstName: string; count: number }> {
    const totals = new Map<number, number>();
    for (const i of this.data.invites) {
      if (i.groupId !== groupId) continue;
      totals.set(i.inviterUserId, (totals.get(i.inviterUserId) ?? 0) + 1);
    }
    return [...totals.entries()]
      .map(([userId, count]) => ({
        userId,
        firstName: this.data.users[String(userId)]?.firstName ?? '',
        count,
      }))
      .sort((a, b) => b.count - a.count || a.userId - b.userId)
      .slice(0, limit);
  }

  listInvites(groupId: number): InviteRow[] {
    return this.data.invites
      .filter((i) => i.groupId === groupId)
      .sort((a, b) => (a.joinedAt < b.joinedAt ? -1 : 1) || a.id - b.id)
      .map((i) => ({ ...i }));
  }

  close(): void {
    // nothing to close for the JSON backend
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createStore(dataDir: string = DATA_DIR): Store {
  try {
    // node:sqlite is built into Node >= 22.5 (experimental) / 24 (stable).
    require('node:sqlite');
    return new SqliteStore(join(dataDir, 'admin-tools.db'));
  } catch {
    console.warn('[admin-tools] node:sqlite unavailable — using JSON file store');
    return new JsonStore(join(dataDir, 'store.json'));
  }
}
