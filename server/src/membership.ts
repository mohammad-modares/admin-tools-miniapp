/**
 * Paid membership (tool 5): Stars purchases that unlock a group's
 * paid-membership gate.
 *
 * Flow: a member buys via POST /api/group/:id/membership/buy, which
 * creates a Stars invoice with payload `memb:<groupId>:<userId>:<uuid>`.
 * Telegram delivers the payment to the bot's `successful_payment`
 * handler, which calls `activateMembership` here. A `membership_expiry`
 * job fires at `expiresAt` and marks the membership expired — the user
 * is NEVER removed from the group when a membership lapses.
 *
 * Idempotency: activation is keyed on the Telegram payment charge id.
 * A redelivered webhook (or a duplicate charge id) returns early
 * without extending the membership or creating a second expiry job.
 */
import { randomUUID } from 'node:crypto';
import { t } from '../../src/shared/i18n/index.js';
import type { MembershipRow, MembershipStatus } from '../../src/shared/types.js';
import {
  ApiError,
  notFound,
  resolveUserLanguage,
  type TelegramApi,
} from './services.js';
import type { Store } from './store.js';

const MEMBERSHIP_PAYLOAD_RE = /^memb:(-?\d+):(\d+):[0-9a-f-]{36}$/;

/** Build the invoice payload for a membership purchase. */
export function membershipPayload(groupId: number, userId: number): string {
  return `memb:${groupId}:${userId}:${randomUUID()}`;
}

/** Parse a `memb:` payload; null when the payload is not one of ours. */
export function parseMembershipPayload(
  payload: string,
): { groupId: number; userId: number } | null {
  const match = MEMBERSHIP_PAYLOAD_RE.exec(payload);
  if (!match) return null;
  return { groupId: Number(match[1]), userId: Number(match[2]) };
}

/**
 * Is this membership row currently usable? A row whose `expiresAt`
 * passed counts as inactive even before the expiry job runs (same
 * derived-from-dates rule as Pro subscriptions).
 */
export function isMembershipActive(
  membership: MembershipRow | null,
  now: Date = new Date(),
): boolean {
  return (
    membership !== null &&
    membership.status === 'active' &&
    new Date(membership.expiresAt).getTime() > now.getTime()
  );
}

/** The caller's own membership status (GET /api/group/:id/membership). */
export function membershipStatus(
  store: Store,
  groupId: number,
  userId: number,
  now: Date = new Date(),
): MembershipStatus {
  const row = store.getMembership(groupId, userId);
  if (!isMembershipActive(row, now)) return { active: false, expiresAt: null };
  return { active: true, expiresAt: row!.expiresAt };
}

export interface MembershipActivation {
  activated: boolean;
  paymentId: number | null;
  /** ISO expiry of the (new or already-confirmed) membership. */
  expiresAt: string | null;
}

/**
 * Activate a membership after a successful Stars payment.
 * Idempotent on `chargeId`: a duplicate charge id never double-activates
 * (returns activated=false with the existing payment id).
 *
 * The membership runs `membershipDays` (from the group's mod settings)
 * from now; the payment row's period fields are set here (they are
 * empty while the invoice is only `issued`), and a `membership_expiry`
 * job is created at `expiresAt`.
 */
export async function activateMembership(
  store: Store,
  api: TelegramApi,
  chargeId: string,
  payload: string,
  now: Date = new Date(),
): Promise<MembershipActivation> {
  const parsed = parseMembershipPayload(payload);
  if (!parsed) throw new ApiError('invalid_input', 400);
  const { groupId, userId } = parsed;

  const existing = store.getPaymentByChargeId(chargeId);
  if (existing && existing.status === 'confirmed') {
    // Redelivered webhook / duplicate charge id — nothing to do.
    const current = store.getMembership(groupId, userId);
    return {
      activated: false,
      paymentId: existing.id,
      expiresAt: current?.expiresAt ?? null,
    };
  }

  const group = store.getGroup(groupId);
  if (!group) throw notFound();
  const settings = store.getModSettings(groupId);
  const expiresAt = new Date(
    now.getTime() + settings.membershipDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  if (existing) {
    // Issued invoice paid: confirm it and fill in the period.
    store.updatePayment(existing.id, {
      status: 'confirmed',
      chargeId,
      periodStartAt: now.toISOString(),
      periodEndAt: expiresAt,
    });
  } else {
    // No issued row (e.g. the invoice was created before a restart
    // dropped it) — record the confirmed payment from the charge.
    store.addPayment({
      groupId,
      payerUserId: userId,
      amountStars: settings.membershipPriceStars,
      chargeId,
      periodStartAt: now.toISOString(),
      periodEndAt: expiresAt,
      status: 'confirmed',
      payload,
    });
  }

  store.upsertMembership({
    groupId,
    userId,
    expiresAt,
    chargeId,
    status: 'active',
    createdAt: now.toISOString(),
  });
  store.addJob({
    kind: 'membership_expiry',
    targetId: userId,
    groupId,
    runAt: expiresAt,
  });

  // Receipt to the payer (best effort — the user may have blocked the bot).
  const lang = resolveUserLanguage(store, userId);
  try {
    await api.sendMessage(
      userId,
      t(lang, 'membership.receipt', { group: group.title, date: expiresAt }),
    );
  } catch {
    // Best effort only.
  }
  const payment = store.getPaymentByChargeId(chargeId);
  return { activated: true, paymentId: payment?.id ?? null, expiresAt };
}

/**
 * Mark a membership expired (admin revoke). Does NOT remove the user
 * from the group. Returns false when there was no membership to revoke.
 */
export function revokeMembership(
  store: Store,
  groupId: number,
  userId: number,
): boolean {
  const row = store.getMembership(groupId, userId);
  if (!row) return false;
  if (row.status === 'expired') return true;
  store.upsertMembership({ ...row, status: 'expired' });
  return true;
}

/**
 * Worker procedure for a `membership_expiry` job (job.targetId is the
 * user id, job.groupId the group). Marks the membership expired once
 * `expiresAt` has passed and notifies the user privately (best effort).
 * Does NOT remove the user from the group.
 */
export async function expireMembership(
  store: Store,
  api: TelegramApi,
  job: { targetId: number; groupId: number },
  now: Date = new Date(),
): Promise<{ expired: boolean }> {
  const row = store.getMembership(job.groupId, job.targetId);
  if (!row || row.status !== 'active') return { expired: false };
  if (new Date(row.expiresAt).getTime() > now.getTime()) {
    // Job ran early (clock skew / re-run) — not expired yet.
    return { expired: false };
  }
  store.upsertMembership({ ...row, status: 'expired' });
  const group = store.getGroup(job.groupId);
  const lang = resolveUserLanguage(store, job.targetId);
  try {
    await api.sendMessage(
      job.targetId,
      t(lang, 'membership.expired', {
        group: group?.title ?? String(job.groupId),
      }),
    );
  } catch {
    // Best effort — e.g. the user never started the bot (403).
  }
  return { expired: true };
}
