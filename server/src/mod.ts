/**
 * Moderation logic for tools 1, 2 and 7 (anti-spam, welcome/rules, FAQ).
 *
 * Pure-ish helpers over the Store + TelegramApi — no grammY imports, so
 * the route module and the bot handlers share exactly this logic.
 *
 * Privacy: message text is processed IN MEMORY ONLY for matching and is
 * never stored. The only things persisted are aggregate counts
 * (message_stats, via the bot handler) and moderation records
 * (warnings + mod_log, which store a short reason string such as
 * 'banned_word' — never the message text).
 *
 * In-memory state (flood windows, join times, FAQ rate limits) is
 * single-process by design, like the flood control in the plan (§2):
 * a restart resets the windows, which only ever makes moderation
 * briefly more lenient, never stricter.
 */
import type { FaqRuleRow, ModSettingsRow } from '../../src/shared/types.js';
import type { ChatPermissions, TelegramApi } from './services.js';
import type { Store } from './store.js';

/** Permissions that silence a member completely (mute). */
export const MUTED_PERMISSIONS: ChatPermissions = {
  can_send_messages: false,
  can_send_media_messages: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
};

/** Permissions that restore a member fully (used by the verify flow). */
export const FULL_PERMISSIONS: ChatPermissions = {
  can_send_messages: true,
  can_send_media_messages: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
};

// ---------------------------------------------------------------------------
// Flood control — in-memory sliding window per (group, user)
// ---------------------------------------------------------------------------

const floodWindows = new Map<string, number[]>();

/**
 * Record a message timestamp and report whether the user has now sent
 * more than `floodMaxMessages` messages inside `floodWindowSeconds`.
 * Timestamps older than the window are dropped on each call.
 */
export function isFlood(
  settings: ModSettingsRow,
  groupId: number,
  userId: number,
  nowMs: number = Date.now(),
): boolean {
  const key = `${groupId}:${userId}`;
  const windowMs = settings.floodWindowSeconds * 1000;
  const cutoff = nowMs - windowMs;
  const kept = (floodWindows.get(key) ?? []).filter((t) => t > cutoff);
  kept.push(nowMs);
  floodWindows.set(key, kept);
  return kept.length > settings.floodMaxMessages;
}

/** Test helper. */
export function clearFloodWindows(): void {
  floodWindows.clear();
}

// ---------------------------------------------------------------------------
// New-member grace period — in-memory join times
// ---------------------------------------------------------------------------

const joinTimes = new Map<string, number>();

export function recordMemberJoin(groupId: number, userId: number, nowMs: number = Date.now()): void {
  joinTimes.set(`${groupId}:${userId}`, nowMs);
}

/**
 * True while the user is still inside the group's new-member grace
 * period. Unknown join time (bot restarted, or the user joined before
 * the bot saw it) counts as NOT new — fail open, never delete a
 * long-standing member's link on a guess.
 */
export function isWithinGracePeriod(
  settings: ModSettingsRow,
  groupId: number,
  userId: number,
  nowMs: number = Date.now(),
): boolean {
  const joinedAt = joinTimes.get(`${groupId}:${userId}`);
  if (joinedAt === undefined) return false;
  return nowMs - joinedAt < settings.newMemberGraceHours * 60 * 60 * 1000;
}

/** Test helper. */
export function clearMemberJoins(): void {
  joinTimes.clear();
}

// ---------------------------------------------------------------------------
// Matching helpers (all case-insensitive substring, in memory)
// ---------------------------------------------------------------------------

export function findBannedWord(text: string, bannedWords: string[]): string | null {
  const lower = text.toLowerCase();
  for (const word of bannedWords) {
    const needle = word.toLowerCase();
    if (needle && lower.includes(needle)) return word;
  }
  return null;
}

export interface LinkLikeMessage {
  entities?: Array<{ type: string }> | undefined;
  forward_origin?: unknown;
}

/**
 * True when the message carries a URL entity (url / text_link) or is a
 * forward (forward_origin present). Plain text that merely mentions a
 * domain without an entity does not count.
 */
export function hasLinkOrForward(message: LinkLikeMessage): boolean {
  if (message.forward_origin !== undefined && message.forward_origin !== null) return true;
  return (message.entities ?? []).some(
    (e) => e.type === 'url' || e.type === 'text_link',
  );
}

export function matchFaq(text: string, rules: FaqRuleRow[]): FaqRuleRow | null {
  const lower = text.toLowerCase();
  for (const rule of rules) {
    for (const keyword of rule.keywords) {
      const needle = keyword.toLowerCase();
      if (needle && lower.includes(needle)) return rule;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// FAQ rate limit — at most one FAQ reply per group per 30 s (in memory)
// ---------------------------------------------------------------------------

const FAQ_REPLY_INTERVAL_MS = 30_000;
const lastFaqReplyAt = new Map<number, number>();

export function canSendFaqReply(groupId: number, nowMs: number = Date.now()): boolean {
  const last = lastFaqReplyAt.get(groupId) ?? 0;
  if (nowMs - last < FAQ_REPLY_INTERVAL_MS) return false;
  lastFaqReplyAt.set(groupId, nowMs);
  return true;
}

/** Test helper. */
export function clearFaqRateLimits(): void {
  lastFaqReplyAt.clear();
}

// ---------------------------------------------------------------------------
// Warnings + escalation
// ---------------------------------------------------------------------------

export type WarnAction = 'mute' | 'ban' | 'kick';

export interface WarnOutcome {
  /** Total warnings the user now has in this group. */
  warnings: number;
  /** The escalation action applied, if the threshold was reached. */
  actionApplied: WarnAction | null;
}

/**
 * Apply a warn action via the Telegram API. Kick = ban + immediate
 * unban (the user may rejoin); mute is time-limited.
 */
export async function applyWarnAction(
  api: TelegramApi,
  groupId: number,
  userId: number,
  action: WarnAction,
  muteMinutes: number,
  nowMs: number = Date.now(),
): Promise<void> {
  if (action === 'mute') {
    const untilDate = Math.floor(nowMs / 1000) + muteMinutes * 60;
    await api.restrictChatMember(groupId, userId, MUTED_PERMISSIONS, untilDate);
  } else if (action === 'ban') {
    await api.banChatMember(groupId, userId);
  } else {
    await api.banChatMember(groupId, userId);
    await api.unbanChatMember(groupId, userId);
  }
}

/**
 * Record a warning for `reason` (a short code such as 'flood' or
 * 'banned_word' — never message text), log it, and escalate when the
 * user's warning count reaches `warnThreshold`: apply warnAction and
 * log that too.
 *
 * Escalation fires whenever the count is at or above the threshold, so
 * a repeat offender re-triggers the action (a mute is renewed, a ban
 * is re-applied). `warnedBy` is the bot itself (0) — moderation is
 * automatic, not by a human admin.
 */
export async function recordWarningAndEscalate(
  store: Store,
  api: TelegramApi,
  settings: ModSettingsRow,
  groupId: number,
  userId: number,
  reason: string,
  nowMs: number = Date.now(),
): Promise<WarnOutcome> {
  store.addModWarning({
    groupId,
    userId,
    reason,
    action: null,
    warnedBy: 0,
  });
  store.addModLog({
    groupId,
    actorUserId: 0,
    action: 'warning',
    targetUserId: userId,
    detail: reason,
  });
  const warnings = store.countWarnings(groupId, userId);
  if (warnings < settings.warnThreshold) {
    return { warnings, actionApplied: null };
  }
  const action = settings.warnAction;
  await applyWarnAction(api, groupId, userId, action, settings.muteMinutes, nowMs);
  store.addModLog({
    groupId,
    actorUserId: 0,
    action: `warn_action_${action}`,
    targetUserId: userId,
    detail: `warnings=${warnings}`,
  });
  return { warnings, actionApplied: action };
}
