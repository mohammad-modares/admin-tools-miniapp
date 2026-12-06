import type { Plan } from './types.js';

/**
 * Stars pricing — single source of truth for client and server.
 * Currency is XTR (Telegram Stars). One subscription = one group, one month.
 *
 * The spec fixes the launch price at 150 Stars (the proven price of one Pro
 * tool in the market); the final price inside the 150–200 range is set by
 * A/B testing in closed beta, so the value lives in exactly one place.
 */
export const PRO_PRICE_STARS = 150;

/** First subscription of a group is free for this many days. */
export const TRIAL_DAYS = 7;

/** How far ahead an unpaid invoice is valid before it expires. */
export const INVOICE_TTL_HOURS = 48;

/** Hours a winner has to claim the prize before the first reserve replaces them. */
export const WINNER_CLAIM_HOURS = 48;

/** Days before subscription expiry that the admin gets a reminder. */
export const EXPIRY_REMINDER_DAYS = 3;

/** Days a removed bot's group data is kept before auto-deletion. */
export const REMOVED_GROUP_RETENTION_DAYS = 30;

export interface PlanCaps {
  maxActiveGiveaways: number;
  maxGiveawayParticipants: number;
  maxActivePolls: number;
  maxActiveEvents: number;
  maxComingResponses: number;
  maxEventResponses: number;
  cumulativeQuizLeaderboard: boolean;
  csvExport: boolean;
  seniorityCondition: boolean;
  excludeRecentWinners: boolean;
  publicPageBrandingRemoved: boolean;
  // -- new tools (Dec 2026) ------------------------------------------------
  /** Tool 3: analytics (messages per day / top members / busy hours). */
  analytics: boolean;
  /** Tool 4: scheduled announcements. */
  scheduledPosts: boolean;
  /** Tool 5: configuring paid membership (selling memberships). */
  paidMembershipConfig: boolean;
  /** Tool 6: invite contest (prize draw). The leaderboard itself is free. */
  inviteContest: boolean;
  /** Tool 7: max FAQ auto-reply rules per group (Infinity = unlimited). */
  faqRulesLimit: number;
}

export const PLAN_CAPS: Record<Plan, PlanCaps> = {
  free: {
    maxActiveGiveaways: 1,
    maxGiveawayParticipants: 100,
    maxActivePolls: 2,
    maxActiveEvents: 1,
    maxComingResponses: 100,
    maxEventResponses: 100,
    cumulativeQuizLeaderboard: false,
    csvExport: false,
    seniorityCondition: false,
    excludeRecentWinners: false,
    publicPageBrandingRemoved: false,
    // New tools (§1 of the seven-tools plan): anti-spam, welcome/rules
    // and the moderation log are free; analytics, scheduled posts, paid
    // membership config and invite contests are Pro; FAQ is free up to
    // 10 rules per group.
    analytics: false,
    scheduledPosts: false,
    paidMembershipConfig: false,
    inviteContest: false,
    faqRulesLimit: 10,
  },
  pro: {
    maxActiveGiveaways: Number.POSITIVE_INFINITY,
    maxGiveawayParticipants: 10_000,
    maxActivePolls: Number.POSITIVE_INFINITY,
    maxActiveEvents: Number.POSITIVE_INFINITY,
    maxComingResponses: Number.POSITIVE_INFINITY,
    maxEventResponses: 5_000,
    cumulativeQuizLeaderboard: true,
    csvExport: true,
    seniorityCondition: true,
    excludeRecentWinners: true,
    publicPageBrandingRemoved: true,
    analytics: true,
    scheduledPosts: true,
    paidMembershipConfig: true,
    inviteContest: true,
    faqRulesLimit: Number.POSITIVE_INFINITY,
  },
};

/** Invoice title/description for the Pro subscription (English, per Bot API). */
export const PRO_INVOICE_TITLE = 'Admin Tools Pro — 1 group, 1 month';
export const PRO_INVOICE_DESCRIPTION =
  'Pro subscription for one Telegram group: unlimited giveaways, polls and events, CSV export, and no branding on public result pages.';
