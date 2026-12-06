/**
 * Worker: runs due jobs (draws, poll closes, event reminders, expiry
 * reminders) plus the 48h winner-replacement check.
 *
 * Both the in-process 60 s timer (index.ts) and POST /api/cron/run call
 * the same `runDueJobs()`. Every handler is idempotent: re-running a
 * `done` job is a no-op, and a draw never runs with incomplete
 * membership data (3 retries, then the job is delayed 5 min and the
 * admin is notified).
 */
import { t } from '../../src/shared/i18n/index.js';
import { WINNER_CLAIM_HOURS } from '../../src/shared/pricing.js';
import type { GiveawayRow } from '../../src/shared/types.js';
import { refreshToolMessage } from './bot.js';
import { endInviteContest } from './invites.js';
import { expireMembership } from './membership.js';
import { sendScheduledPost } from './scheduled.js';
import {
  closePoll,
  dropEventLeavers,
  promoteUnclaimedWinnersFor,
  resolveUserLanguage,
  runGiveawayDraw,
  type TelegramApi,
} from './services.js';
import type { Store, StoredJob } from './store.js';

export interface WorkerOptions {
  now?: Date;
  /** Delay between membership-check retries inside a draw (0 in tests). */
  retryDelayMs?: number;
}

export interface WorkerStats {
  processed: number;
  drawn: number;
  deferred: number;
  pollsClosed: number;
  remindersSent: number;
  promotions: number;
  errors: string[];
}

interface JobMeta {
  reminder?: '24h' | '1h' | 'start_check';
  replacement?: boolean;
  cleanup?: boolean;
}

function parseMeta(job: StoredJob): JobMeta {
  if (!job.meta) return {};
  try {
    return JSON.parse(job.meta) as JobMeta;
  } catch {
    return {};
  }
}

async function sendBestEffort(
  api: TelegramApi,
  chatId: number,
  text: string,
): Promise<boolean> {
  try {
    await api.sendMessage(chatId, text);
    return true;
  } catch {
    // Best effort — e.g. the user never started the bot (403). Never
    // retry-loop a private message.
    return false;
  }
}

/** Schedule the 48h winner-replacement check for a drawn giveaway. */
export function scheduleReplacementCheck(store: Store, giveaway: GiveawayRow): void {
  if (!giveaway.drawnAt) return;
  const runAt = new Date(
    new Date(giveaway.drawnAt).getTime() + WINNER_CLAIM_HOURS * 60 * 60 * 1000,
  ).toISOString();
  store.addJob({
    kind: 'giveaway_draw',
    targetId: giveaway.id,
    groupId: giveaway.groupId,
    runAt,
    meta: JSON.stringify({ replacement: true }),
  });
}

/** Notify fresh winners in private (best effort — skip users who never started the bot). */
export async function notifyGiveawayWinners(
  api: TelegramApi,
  store: Store,
  giveaway: GiveawayRow,
  winnerIds: number[],
): Promise<void> {
  for (const winnerId of winnerIds) {
    const lang = resolveUserLanguage(store, winnerId);
    await sendBestEffort(
      api,
      winnerId,
      `${t(lang, 'giveaway.winner')}: ${giveaway.title} — ${t(lang, 'giveaway.claimPrize')} (${t(lang, 'giveaway.claimBefore', { hours: WINNER_CLAIM_HOURS })})`,
    );
  }
}

async function handleGiveawayDraw(
  store: Store,
  api: TelegramApi,
  job: StoredJob,
  meta: JobMeta,
  opts: WorkerOptions,
  stats: WorkerStats,
  now: Date,
): Promise<void> {
  const giveaway = store.getGiveaway(job.targetId);
  if (!giveaway) return; // deleted — nothing to do
  if (meta.replacement) {
    const promotions = promoteUnclaimedWinnersFor(store, giveaway, now);
    stats.promotions += promotions.length;
    const group = store.getGroup(giveaway.groupId);
    for (const p of promotions) {
      const lang = resolveUserLanguage(store, p.newWinnerId);
      await sendBestEffort(
        api,
        p.newWinnerId,
        `${t(lang, 'giveaway.winner')}: ${giveaway.title} — ${t(lang, 'giveaway.claimPrize')}`,
      );
    }
    if (group && promotions.length > 0) {
      await refreshToolMessage(api, store, 'giveaway', giveaway.id, group);
    }
    return;
  }
  if (giveaway.status === 'drawn' || giveaway.status === 'cancelled') return;
  const outcome = await runGiveawayDraw(store, api, giveaway.id, now, {
    retryDelayMs: opts.retryDelayMs,
  });
  if (outcome.status === 'deferred') {
    stats.deferred += 1;
    const runAt = new Date(now.getTime() + 5 * 60 * 1000).toISOString();
    store.delayJob(job.id, runAt, outcome.reason);
    // Notify the admin who created the giveaway.
    await sendBestEffort(
      api,
      giveaway.createdBy,
      `Draw delayed for "${giveaway.title}": membership could not be verified. Retrying in 5 minutes. (${outcome.reason})`,
    );
    throw new Error(`draw deferred: ${outcome.reason}`);
  }
  if (outcome.status === 'drawn') {
    stats.drawn += 1;
    const drawn = store.getGiveaway(giveaway.id);
    if (drawn) scheduleReplacementCheck(store, drawn);
    const group = store.getGroup(giveaway.groupId);
    if (group) {
      await refreshToolMessage(api, store, 'giveaway', giveaway.id, group);
    }
    await notifyGiveawayWinners(api, store, giveaway, outcome.winners);
  }
}

async function handlePollClose(
  store: Store,
  api: TelegramApi,
  job: StoredJob,
  opts: WorkerOptions,
  stats: WorkerStats,
): Promise<void> {
  const poll = store.getPoll(job.targetId);
  if (!poll || poll.closed) return;
  closePoll(store, poll);
  stats.pollsClosed += 1;
  const group = store.getGroup(poll.groupId);
  if (group) {
    await refreshToolMessage(api, store, 'poll', poll.id, group);
  }
}

async function handleEventReminder(
  store: Store,
  api: TelegramApi,
  job: StoredJob,
  meta: JobMeta,
  _opts: WorkerOptions,
  stats: WorkerStats,
): Promise<void> {
  const event = store.getEvent(job.targetId);
  if (!event || event.cancelled) return;
  if (meta.reminder === 'start_check') {
    const { promoted } = await dropEventLeavers(store, api, event, {
      retryDelayMs: _opts.retryDelayMs,
    });
    for (const userId of promoted) {
      await sendBestEffort(api, userId, t(resolveUserLanguage(store, userId), 'rsvp.promoted'));
    }
    stats.promotions += promoted.length;
    return;
  }
  if (meta.reminder === '24h' || meta.reminder === '1h') {
    const rsvps = store.listEventRsvps(event.id);
    const hours = meta.reminder === '24h' ? 24 : 1;
    for (const rsvp of rsvps) {
      if (rsvp.status !== 'coming' && rsvp.status !== 'maybe') continue;
      const userLang = resolveUserLanguage(store, rsvp.userId);
      const sent = await sendBestEffort(
        api,
        rsvp.userId,
        `📅 ${event.title} — ${t(userLang, 'rsvp.date')}: ${event.startsAt} (${hours}h)`,
      );
      if (sent) stats.remindersSent += 1;
    }
    return;
  }
}

async function handleSubscriptionExpiry(
  store: Store,
  api: TelegramApi,
  job: StoredJob,
  meta: JobMeta,
): Promise<void> {
  if (meta.cleanup) {
    // Bot was removed 30 days ago — delete the group's data.
    store.deleteGroupData(job.groupId);
    return;
  }
  const group = store.getGroup(job.groupId);
  if (!group) return;
  await sendBestEffort(
    api,
    group.id,
    `Pro for "${group.title}" expires in 3 days (${group.subscriptionEndsAt ?? ''}). Renew from the dashboard to keep Pro features.`,
  );
}

export async function runDueJobs(
  store: Store,
  api: TelegramApi,
  opts: WorkerOptions = {},
): Promise<WorkerStats> {
  const now = opts.now ?? new Date();
  const stats: WorkerStats = {
    processed: 0,
    drawn: 0,
    deferred: 0,
    pollsClosed: 0,
    remindersSent: 0,
    promotions: 0,
    errors: [],
  };
  const jobs = store.claimDueJobs(now.toISOString(), 50);
  for (const job of jobs) {
    stats.processed += 1;
    try {
      const meta = parseMeta(job);
      if (job.kind === 'giveaway_draw') {
        await handleGiveawayDraw(store, api, job, meta, opts, stats, now);
      } else if (job.kind === 'poll_close') {
        await handlePollClose(store, api, job, opts, stats);
      } else if (job.kind === 'event_reminder') {
        await handleEventReminder(store, api, job, meta, opts, stats);
      } else if (job.kind === 'subscription_expiry') {
        await handleSubscriptionExpiry(store, api, job, meta);
      } else if (job.kind === 'membership_expiry') {
        // job.targetId is the member's user id; the procedure marks the
        // membership expired and notifies the user (never removes them).
        await expireMembership(store, api, job, now);
      } else if (job.kind === 'invite_contest_end') {
        // Re-checks the settings first: if the contest was disabled or
        // its end date moved after this job was scheduled, it no-ops.
        await endInviteContest(store, api, job.groupId, {
          now,
          actorUserId: 0, // system / scheduled job
          expectedEndsAt: job.runAt,
        });
      } else if (job.kind === 'scheduled_post') {
        await sendScheduledPost(store, api, job);
      }
      // A deferred draw throws above after delaying the job; a normal
      // completion lands here. Don't mark a delayed job done.
      store.markJobDone(job.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A deferred draw already delayed the job; don't fail it as well.
      if (message.startsWith('draw deferred:')) {
        stats.errors.push(message);
        continue;
      }
      stats.errors.push(message);
      store.markJobFailed(job.id, message);
    }
  }
  return stats;
}
