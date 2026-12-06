/**
 * Scheduled announcements (tool 4, Pro): create/list/cancel logic plus
 * the worker send procedure.
 *
 * Creating a post also creates a `scheduled_post` job at `sendAt` (the
 * post id is both the job's targetId and in its meta). The worker send
 * is idempotent: a post already `sent` is never re-sent, a `cancelled`
 * (or missing) post is skipped, and the post is marked `sent` as soon
 * as its message goes out — pinning is best-effort afterwards, so a
 * pin failure can never cause a duplicate send on retry.
 */
import type { ScheduledPostRow } from '../../src/shared/types.js';
import { ApiError, invalidInput, type TelegramApi } from './services.js';
import type { Store, StoredJob } from './store.js';

/** Scheduled-post text: 1–4000 chars (plan §5). */
export const MAX_SCHEDULED_TEXT = 4000;
/** A post may be scheduled at most 30 days ahead (plan §5). */
export const MAX_SCHEDULE_DAYS = 30;

export interface ParsedScheduledPostInput {
  text: string;
  sendAt: Date;
  pin: boolean;
}

export function parseScheduledPostInput(
  body: unknown,
  now: Date = new Date(),
): ParsedScheduledPostInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!text || text.length > MAX_SCHEDULED_TEXT) throw invalidInput();
  if (typeof b.sendAt !== 'string') throw invalidInput();
  const sendAt = new Date(b.sendAt);
  if (Number.isNaN(sendAt.getTime())) throw invalidInput();
  const diffMs = sendAt.getTime() - now.getTime();
  if (diffMs <= 0 || diffMs > MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000) {
    throw invalidInput();
  }
  return { text, sendAt, pin: b.pin === true };
}

/**
 * Create the post row and its `scheduled_post` job at `sendAt`.
 * Returns the created row.
 */
export function createScheduledPost(
  store: Store,
  groupId: number,
  createdBy: number,
  input: ParsedScheduledPostInput,
): ScheduledPostRow {
  const id = store.createScheduledPost({
    groupId,
    text: input.text,
    sendAt: input.sendAt.toISOString(),
    pin: input.pin,
    createdBy,
  });
  store.addJob({
    kind: 'scheduled_post',
    targetId: id,
    groupId,
    runAt: input.sendAt.toISOString(),
    meta: JSON.stringify({ postId: id }),
  });
  const row = store.getScheduledPost(id);
  if (!row) throw new Error('scheduled post just created but not found');
  return row;
}

/**
 * Cancel a post (admin DELETE). Idempotent: cancelling an already
 * cancelled post is a no-op. The worker skips cancelled jobs, so a
 * post cancelled after its job was claimed but before it ran is still
 * never sent. Throws ApiError('not_found') for a missing post or one
 * belonging to another group.
 */
export function cancelScheduledPost(
  store: Store,
  groupId: number,
  postId: number,
): void {
  const post = store.getScheduledPost(postId);
  if (!post || post.groupId !== groupId) {
    throw new ApiError('not_found', 404);
  }
  if (post.status === 'cancelled') return;
  store.updateScheduledPost(postId, { status: 'cancelled' });
}

export type SendScheduledPostOutcome = 'sent' | 'already' | 'cancelled' | 'missing';

/**
 * The worker procedure for a `scheduled_post` job. Loads the post;
 * missing/cancelled → done (no send); already sent → done (never
 * re-send). Otherwise sends the admin's text to the group, pins it
 * when requested, and marks the post sent with the message id.
 *
 * A send failure throws (the job is retried, up to 3 attempts, and the
 * post stays `pending` so the retry can still send it once). A pin
 * failure is swallowed: the message is already out and the post is
 * marked sent first, so a retry can never duplicate it.
 */
export async function sendScheduledPost(
  store: Store,
  api: TelegramApi,
  job: StoredJob,
): Promise<SendScheduledPostOutcome> {
  const postId = parsePostId(job) ?? job.targetId;
  const post = store.getScheduledPost(postId);
  if (!post) return 'missing';
  if (post.status === 'cancelled') return 'cancelled';
  if (post.status === 'sent') return 'already';
  const { messageId } = await api.sendMessage(post.groupId, post.text);
  store.updateScheduledPost(post.id, { status: 'sent', sentMessageId: messageId });
  if (post.pin) {
    try {
      await api.pinChatMessage(post.groupId, messageId);
    } catch {
      // Best effort: the message is already sent and the post is
      // marked sent, so a failed pin must not cause a re-send.
    }
  }
  return 'sent';
}

function parsePostId(job: StoredJob): number | null {
  if (!job.meta) return null;
  try {
    const meta = JSON.parse(job.meta) as { postId?: unknown };
    return typeof meta.postId === 'number' ? meta.postId : null;
  } catch {
    return null;
  }
}
