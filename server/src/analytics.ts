/**
 * Analytics (tool 3, Pro): build the AnalyticsResponse from the store.
 *
 * All series come from `message_stats` (aggregate per-user per-day
 * counts — message text is never stored). The window is the last `days`
 * days including today (UTC), matching the store's window semantics.
 *
 * `membersJoined` counts `invites` rows whose `joinedAt` falls in the
 * window. Join events are NOT stored separately and `users` first-seen
 * is not a reliable join signal, so this is invites only — no number
 * is invented (see CONTRACT.md).
 */
import type { AnalyticsResponse } from '../../src/shared/types.js';
import type { Store } from './store.js';

/** Top-members list size. */
export const TOP_MEMBERS_LIMIT = 10;

/** 'YYYY-MM-DD' for `daysBack` days before today (UTC). */
function dayOffset(daysBack: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysBack);
  return d.toISOString().slice(0, 10);
}

/** First day (inclusive) of the last `days` days, as an ISO timestamp. */
function windowStartIso(days: number): string {
  return `${dayOffset(Math.max(days, 1) - 1)}T00:00:00.000Z`;
}

export function buildAnalytics(
  store: Store,
  groupId: number,
  days: number,
): AnalyticsResponse {
  const startIso = windowStartIso(days);
  const membersJoined = store
    .listInvites(groupId)
    .filter((invite) => invite.joinedAt >= startIso).length;
  return {
    messagesPerDay: store.getMessagesPerDay(groupId, days),
    topMembers: store.getTopMembers(groupId, days, TOP_MEMBERS_LIMIT),
    busyHours: store.getBusyHours(groupId, days),
    inactive: store.getInactiveMembers(groupId, days),
    membersJoined,
  };
}
