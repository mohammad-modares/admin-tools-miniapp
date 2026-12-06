/**
 * Invite & referral tracking (tool 6): leaderboard (FREE) and the
 * invite contest (PRO — top 3 inviters win).
 *
 * Recording invites lives in the bot's `chat_member` handler (agent B's
 * area, not this file): when a user joins, the inviter is
 * `ctx.chatMember.invite_link?.creator` — and ONLY that. `from` is the
 * user who changed the member's status (often an admin approving a join
 * request), NOT the inviter, so it must never be used as the inviter.
 * Telegram only fills `invite_link` for joins via an invite link; joins
 * by other means (added by an admin, public-group join) have no
 * inviter and are simply not counted. That under-count is a Telegram
 * limitation, documented here rather than worked around with a guess.
 */
import { t } from '../../src/shared/i18n/index.js';
import type { InviteLeaderboardResponse } from '../../src/shared/types.js';
import type { TelegramApi } from './services.js';
import type { Store } from './store.js';

export interface ContestWinner {
  userId: number;
  firstName: string;
  count: number;
}

export interface ContestEndResult {
  ended: boolean;
  winners: ContestWinner[];
}

/** Leaderboard response for GET /api/group/:id/invites. */
export function inviteLeaderboard(
  store: Store,
  groupId: number,
  limit = 10,
): InviteLeaderboardResponse {
  const settings = store.getModSettings(groupId);
  return {
    leaders: store.getInviteLeaderboard(groupId, limit),
    contest: {
      enabled: settings.inviteContestEnabled,
      endsAt: settings.inviteContestEndsAt,
    },
  };
}

export interface EndContestOptions {
  now?: Date;
  /**
   * The admin (or 0 = system / scheduled job) ending the contest.
   * Recorded in the mod log.
   */
  actorUserId?: number;
  /**
   * When set, the contest only ends if the stored `inviteContestEndsAt`
   * still equals this value. The worker passes the job's `runAt`: if an
   * admin moved the end date after the job was scheduled, the stale job
   * is a no-op instead of ending the contest early.
   */
  expectedEndsAt?: string;
}

/**
 * End the invite contest: top 3 inviters, result message in the group,
 * mod-log entry, contest disabled.
 *
 * No-op (ended=false) when the contest is disabled, has no end date, or
 * (with `expectedEndsAt`) the end date moved since the job was created.
 * The result post is best effort — a failed send still ends the contest
 * (the end is time-based; keeping it enabled forever would be worse).
 */
export async function endInviteContest(
  store: Store,
  api: TelegramApi,
  groupId: number,
  opts: EndContestOptions = {},
): Promise<ContestEndResult> {
  const now = opts.now ?? new Date();
  const actorUserId = opts.actorUserId ?? 0;
  const settings = store.getModSettings(groupId);
  if (!settings.inviteContestEnabled || !settings.inviteContestEndsAt) {
    return { ended: false, winners: [] };
  }
  if (
    opts.expectedEndsAt !== undefined &&
    opts.expectedEndsAt !== settings.inviteContestEndsAt
  ) {
    // The admin moved the end date after this job was scheduled.
    return { ended: false, winners: [] };
  }

  const winners = store.getInviteLeaderboard(groupId, 3);
  const group = store.getGroup(groupId);
  const lang = group?.defaultLanguage ?? 'en';
  const groupTitle = group?.title ?? String(groupId);
  const lines: string[] = [
    t(lang, 'invites.contestResultTitle', { group: groupTitle }),
    '',
  ];
  if (winners.length === 0) {
    lines.push(t(lang, 'invites.contestResultEmpty'));
  } else {
    winners.forEach((w, i) => {
      lines.push(
        t(lang, 'invites.contestResultLine', {
          rank: i + 1,
          name: w.firstName,
          count: w.count,
        }),
      );
    });
  }
  try {
    await api.sendMessage(groupId, lines.join('\n'));
  } catch {
    // Best effort — the contest still ends below.
  }
  store.addModLog({
    groupId,
    actorUserId,
    action: 'invite_contest_end',
    targetUserId: null,
    detail: JSON.stringify({
      winners: winners.map((w) => ({ userId: w.userId, count: w.count })),
      endedAt: now.toISOString(),
    }),
  });
  store.updateModSettings(groupId, {
    inviteContestEnabled: false,
    inviteContestEndsAt: null,
  });
  return { ended: true, winners };
}
