import type { LanguageCode } from './languages.js';

/** The unit of sale is the group, not the user. */
export type Plan = 'free' | 'pro';

export type GroupStatus = 'active' | 'bot_removed';

export type GiveawayStatus =
  | 'draft'
  | 'active'
  | 'frozen'
  | 'drawn'
  | 'cancelled';

export type PollKind = 'single' | 'multiple' | 'quiz';

export type RsvpChoice = 'coming' | 'maybe' | 'not_coming' | 'waitlist';

export type PaymentStatus = 'issued' | 'confirmed' | 'refunded';

export type JobKind =
  | 'giveaway_draw'
  | 'poll_close'
  | 'event_reminder'
  | 'subscription_expiry';

export type JobStatus = 'pending' | 'done' | 'failed';

// ---------------------------------------------------------------------------
// Stored entities (mirrors the SQLite tables in server/src/store.ts)
// ---------------------------------------------------------------------------

export interface GroupRow {
  /** Telegram chat id (negative for groups/supergroups). */
  id: number;
  title: string;
  defaultLanguage: LanguageCode;
  /** IANA timezone name, e.g. 'Asia/Tehran'. */
  timezone: string;
  plan: Plan;
  /** ISO timestamp; null = no paid subscription (free, or trial handled via trialEndsAt). */
  subscriptionEndsAt: string | null;
  /** ISO timestamp; null when no trial was ever started. */
  trialEndsAt: string | null;
  status: GroupStatus;
  createdAt: string;
}

export interface UserRow {
  id: number;
  firstName: string;
  username: string | null;
  language: LanguageCode;
  lastSeenAt: string;
}

export interface GiveawayRow {
  id: number;
  groupId: number;
  title: string;
  description: string;
  winnerCount: number;
  reserveCount: number;
  /** ISO timestamp of the draw deadline. */
  deadlineAt: string;
  /** Telegram usernames (without @) of required channels, max 3. Empty = group membership only. */
  requiredChannels: string[];
  /** Pro only: minimum membership age in days, 0 = no requirement. */
  minMembershipDays: number;
  /** Pro only: exclude winners of the group's giveaways in the last 30 days. */
  excludeRecentWinners: boolean;
  /** SHA-256 hex of the seed, published at publish time. */
  seedCommitment: string;
  /** The seed itself (hex). Kept secret until the draw; revealed after. */
  seed: string;
  status: GiveawayStatus;
  /** JSON: winner user ids in draw order. */
  winnerIds: number[];
  /** JSON: reserve user ids in priority order. */
  reserveIds: number[];
  /** ISO timestamp when the draw ran (null until drawn). */
  drawnAt: string | null;
  /** SHA-256 hex of the frozen eligible-participant list. */
  listHash: string | null;
  /** Public result page token (random, in the URL — never the ids). */
  publicToken: string;
  /** Cancel reason, shown on the public page. */
  cancelReason: string | null;
  createdBy: number;
  createdAt: string;
}

export interface GiveawayEntryRow {
  giveawayId: number;
  userId: number;
  firstName: string;
  username: string | null;
  enteredAt: string;
  status: 'valid' | 'withdrawn' | 'ineligible';
  /** Why the entry ended up ineligible (e.g. 'left_group', 'is_bot'). Shown on the result page. */
  ineligibleReason: string | null;
  /** ISO timestamp when the winner confirmed the prize (null until then). */
  claimedAt: string | null;
  /** 'winner' | 'reserve' | null — set at draw time. */
  prizeRole: 'winner' | 'reserve' | null;
}

export interface PollRow {
  id: number;
  groupId: number;
  kind: PollKind;
  question: string;
  /** JSON: option strings, 2–10. */
  options: string[];
  /** Max selectable options for kind=multi (1 for single/quiz). */
  maxChoices: number;
  /** Quiz only: index of the correct option. */
  correctOption: number | null;
  /** Quiz only: explanation shown after close. */
  explanation: string;
  anonymous: boolean;
  /** ISO timestamp of auto-close. */
  deadlineAt: string;
  closed: boolean;
  publicToken: string;
  createdBy: number;
  createdAt: string;
}

export interface PollVoteRow {
  pollId: number;
  userId: number;
  /** JSON: selected option indexes. */
  choices: number[];
  /** ms from poll publish to this vote (quiz speed scoring). */
  answerMs: number;
  votedAt: string;
}

export interface EventRow {
  id: number;
  groupId: number;
  title: string;
  description: string;
  /** ISO timestamp of the event start. */
  startsAt: string;
  location: string;
  link: string;
  /** 0 = unlimited. */
  capacity: number;
  cancelled: boolean;
  publicToken: string;
  createdBy: number;
  createdAt: string;
}

export interface EventRsvpRow {
  eventId: number;
  userId: number;
  firstName: string;
  username: string | null;
  status: RsvpChoice;
  /** Waitlist queue position (1-based), 0 when not waitlisted. */
  waitlistPosition: number;
  updatedAt: string;
}

export interface PaymentRow {
  id: number;
  groupId: number;
  payerUserId: number;
  amountStars: number;
  /** Telegram payment charge id — unique key for idempotent activation. */
  chargeId: string;
  /** ISO timestamps of the bought subscription period. */
  periodStartAt: string;
  periodEndAt: string;
  status: PaymentStatus;
  createdAt: string;
}

export interface JobRow {
  id: number;
  kind: JobKind;
  /** giveaway / poll / event / group id the job belongs to. */
  targetId: number;
  groupId: number;
  /** ISO timestamp when the job becomes due. */
  runAt: string;
  status: JobStatus;
  attempts: number;
  lastError: string | null;
}

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

export interface TelegramUser {
  id: number;
  firstName: string;
  username?: string | null;
  languageCode?: string;
}

export interface ToolSummary {
  kind: 'giveaway' | 'poll' | 'event';
  id: number;
  title: string;
  status: string;
  deadlineAt: string | null;
  publicToken: string;
}

export interface DashboardResponse {
  group: {
    id: number;
    title: string;
    plan: Plan;
    defaultLanguage: LanguageCode;
    timezone: string;
    /** ISO timestamp; null when the group has no active paid period. */
    subscriptionEndsAt: string | null;
    /** True while the 7-day trial is running. */
    onTrial: boolean;
    isAdmin: boolean;
  };
  tools: ToolSummary[];
}

/** Groups where the caller is an admin and the bot is still a member. */
export interface MyGroupsResponse {
  groups: Array<{
    id: number;
    title: string;
    plan: Plan;
    defaultLanguage: LanguageCode;
  }>;
}

export interface GiveawayDetail {
  giveaway: GiveawayRow;
  entries: GiveawayEntryRow[];
  myEntry: GiveawayEntryRow | null;
  /** Eligible participant count (valid entries). */
  eligibleCount: number;
}

export interface PollDetail {
  poll: PollRow;
  /** Counts per option index. Revealed live as percentages; raw counts only to admins. */
  counts: number[];
  totalVotes: number;
  myVote: PollVoteRow | null;
  /** Quiz leaderboard (only after close). */
  leaderboard: Array<{ userId: number; firstName: string; points: number }> | null;
}

export interface EventDetail {
  event: EventRow;
  counts: { coming: number; maybe: number; notComing: number; waitlist: number };
  myRsvp: EventRsvpRow | null;
  attendees: Array<{ userId: number; firstName: string; status: RsvpChoice }>;
}

export interface CreateGiveawayRequest {
  title: string;
  description?: string;
  winnerCount: number;
  reserveCount?: number;
  deadlineAt: string;
  requiredChannels?: string[];
  minMembershipDays?: number;
  excludeRecentWinners?: boolean;
}

export interface CreatePollRequest {
  kind: PollKind;
  question: string;
  options: string[];
  maxChoices?: number;
  correctOption?: number;
  explanation?: string;
  anonymous?: boolean;
  deadlineAt: string;
}

export interface CreateEventRequest {
  title: string;
  description?: string;
  startsAt: string;
  location?: string;
  link?: string;
  capacity?: number;
}

export interface SubscriptionResponse {
  plan: Plan;
  onTrial: boolean;
  subscriptionEndsAt: string | null;
  trialEndsAt: string | null;
  /** Price in Stars for one month of Pro for this group. */
  priceStars: number;
  /** Telegram charge id of the group's latest confirmed payment (for refunds). Null when none. */
  lastChargeId: string | null;
}
