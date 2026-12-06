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
  | 'subscription_expiry'
  | 'scheduled_post'
  | 'membership_expiry'
  | 'invite_contest_end';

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
// New tools (Dec 2026): moderation, welcome/rules, FAQ, analytics,
// scheduled posts, paid membership, invites
// ---------------------------------------------------------------------------

/** One row per group; created with defaults on first read. */
export interface ModSettingsRow {
  groupId: number;
  antiSpamEnabled: boolean;
  verifyNewMembers: boolean;
  /** Hours after joining during which link restrictions apply to new members. */
  newMemberGraceHours: number;
  restrictLinksNewMembers: boolean;
  floodMaxMessages: number;
  floodWindowSeconds: number;
  /** Warnings before warnAction fires. */
  warnThreshold: number;
  warnAction: 'mute' | 'ban' | 'kick';
  /** Minutes a warn-action mute lasts. */
  muteMinutes: number;
  /** Case-insensitive substring matches (lowercased at match time). */
  bannedWords: string[];
  lockdown: boolean;
  welcomeEnabled: boolean;
  welcomeText: string;
  rulesText: string;
  faqEnabled: boolean;
  paidMembershipEnabled: boolean;
  membershipPriceStars: number;
  membershipDays: number;
  inviteContestEnabled: boolean;
  /** ISO timestamp when the invite contest ends; null when no contest. */
  inviteContestEndsAt: string | null;
}

export interface ModWarningRow {
  id: number;
  groupId: number;
  userId: number;
  reason: string;
  /** The action applied with this warning, if any (e.g. 'mute'|'ban'|'kick'|'delete'). */
  action: string | null;
  warnedBy: number;
  createdAt: string;
}

export interface ModLogRow {
  id: number;
  groupId: number;
  actorUserId: number;
  action: string;
  targetUserId: number | null;
  detail: string;
  createdAt: string;
}

export interface FaqRuleRow {
  id: number;
  groupId: number;
  /** Keywords matched case-insensitively (substring) against message text. */
  keywords: string[];
  reply: string;
  createdBy: number;
  createdAt: string;
}

export type ScheduledPostStatus = 'pending' | 'sent' | 'cancelled';

export interface ScheduledPostRow {
  id: number;
  groupId: number;
  text: string;
  /** ISO timestamp when the post should be sent. */
  sendAt: string;
  pin: boolean;
  status: ScheduledPostStatus;
  createdBy: number;
  createdAt: string;
  sentMessageId: number | null;
}

export type MembershipStatusKind = 'active' | 'expired';

export interface MembershipRow {
  groupId: number;
  userId: number;
  expiresAt: string;
  chargeId: string;
  status: MembershipStatusKind;
  createdAt: string;
}

export interface InviteRow {
  id: number;
  groupId: number;
  inviterUserId: number;
  inviteeUserId: number;
  joinedAt: string;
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

// ---------------------------------------------------------------------------
// API DTOs for the new tools (Dec 2026)
// ---------------------------------------------------------------------------

/** GET/PUT /api/group/:id/mod-settings — the row itself is the response. */
export type ModSettingsResponse = ModSettingsRow;

export interface AnalyticsResponse {
  messagesPerDay: Array<{ day: string; count: number }>;
  topMembers: Array<{ userId: number; firstName: string; count: number }>;
  /** Message counts by hour of day (0–23 UTC; the client renders in the group's timezone). */
  busyHours: Array<{ hour: number; count: number }>;
  inactive: Array<{ userId: number; firstName: string; lastActiveAt: string }>;
  /**
   * Joins in the window, counted from recorded `invites` rows. Join
   * events are NOT stored separately, and `users` first-seen is not a
   * reliable join signal, so this is invites only — see the plan (§3).
   */
  membersJoined: number;
}

/** A scheduled post as returned by the API (the row itself). */
export type ScheduledPostDetail = ScheduledPostRow;

export interface MembershipStatus {
  active: boolean;
  /** ISO timestamp when the membership expires; null when none. */
  expiresAt: string | null;
}

export interface InviteLeaderboardResponse {
  leaders: Array<{ userId: number; firstName: string; count: number }>;
  contest: { enabled: boolean; endsAt: string | null } | null;
}

export interface ModLogResponse {
  entries: ModLogRow[];
}

export interface FaqListResponse {
  rules: FaqRuleRow[];
}
