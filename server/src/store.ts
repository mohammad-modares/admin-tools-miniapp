import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LanguageCode } from '../../src/shared/languages.js';
import type {
  EventRow,
  EventRsvpRow,
  GiveawayEntryRow,
  GiveawayRow,
  GroupRow,
  JobRow,
  PaymentRow,
  PollRow,
  PollVoteRow,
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
  };
}

class JsonStore implements Store {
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
    this.flush();
  }

  deleteUserData(userId: number): void {
    this.data.giveawayEntries = this.data.giveawayEntries.filter((e) => e.userId !== userId);
    this.data.pollVotes = this.data.pollVotes.filter((v) => v.userId !== userId);
    this.data.eventRsvps = this.data.eventRsvps.filter((r) => r.userId !== userId);
    delete this.data.users[String(userId)];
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
