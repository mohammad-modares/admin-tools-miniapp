/**
 * Monetization routes (tools 5 + 6): paid membership (PRO to configure)
 * and invite tracking (leaderboard FREE, contest PRO).
 *
 *   PUT  /api/group/:id/monetization-settings (admin, Pro)
 *   GET  /api/group/:id/membership            (member — own status)
 *   POST /api/group/:id/membership/buy        (member — Stars invoice)
 *   POST /api/group/:id/membership/revoke     (admin)
 *   GET  /api/group/:id/invites              (admin — leaderboard)
 *   POST /api/group/:id/invite-contest/end    (admin, Pro)
 */
import type { Express } from 'express';
import { t } from '../../../src/shared/i18n/index.js';
import type { ModSettingsRow } from '../../../src/shared/types.js';
import { endInviteContest, inviteLeaderboard } from '../invites.js';
import {
  membershipPayload,
  membershipStatus,
  revokeMembership,
} from '../membership.js';
import { createStarsInvoice } from '../payments.js';
import type { RouteContext } from '../routeContext.js';
import { invalidInput, notFound, planCaps } from '../services.js';

const MAX_CONTEST_DAYS = 90;

function asInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function asBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface ParsedMonetizationInput {
  paidMembershipEnabled?: boolean;
  membershipPriceStars?: number;
  membershipDays?: number;
  inviteContestEnabled?: boolean;
  /** ISO string, or null to clear the end date. */
  inviteContestEndsAt?: string | null;
}

/**
 * Validate the monetization-settings body. `inviteContestEndsAt` must be
 * in the future and at most 90 days out; enabling a contest without any
 * end date (neither provided nor already stored) is invalid, because the
 * `invite_contest_end` job needs a run time.
 */
function parseMonetizationInput(
  body: unknown,
  current: ModSettingsRow,
  now: Date = new Date(),
): ParsedMonetizationInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const out: ParsedMonetizationInput = {};

  if (b.paidMembershipEnabled !== undefined) {
    const v = asBool(b.paidMembershipEnabled);
    if (v === null) throw invalidInput();
    out.paidMembershipEnabled = v;
  }
  if (b.membershipPriceStars !== undefined) {
    const v = asInt(b.membershipPriceStars);
    if (v === null || v < 1 || v > 10_000) throw invalidInput();
    out.membershipPriceStars = v;
  }
  if (b.membershipDays !== undefined) {
    const v = asInt(b.membershipDays);
    if (v === null || v < 1 || v > 365) throw invalidInput();
    out.membershipDays = v;
  }
  if (b.inviteContestEnabled !== undefined) {
    const v = asBool(b.inviteContestEnabled);
    if (v === null) throw invalidInput();
    out.inviteContestEnabled = v;
  }
  if (b.inviteContestEndsAt !== undefined) {
    if (b.inviteContestEndsAt === null) {
      out.inviteContestEndsAt = null;
    } else {
      const d = parseIsoDate(b.inviteContestEndsAt);
      if (!d) throw invalidInput();
      const diffMs = d.getTime() - now.getTime();
      if (diffMs <= 0 || diffMs > MAX_CONTEST_DAYS * 24 * 60 * 60 * 1000) {
        throw invalidInput();
      }
      out.inviteContestEndsAt = d.toISOString();
    }
  }

  const enablingContest =
    out.inviteContestEnabled === true && !current.inviteContestEnabled;
  const effectiveEndsAt =
    out.inviteContestEndsAt !== undefined
      ? out.inviteContestEndsAt
      : current.inviteContestEndsAt;
  if (
    (enablingContest || out.inviteContestEnabled === true) &&
    effectiveEndsAt === null
  ) {
    throw invalidInput();
  }
  return out;
}

export function registerMonetizeRoutes(app: Express, ctx: RouteContext): void {
  const { store, api, config } = ctx;

  // --- monetization settings (admin, Pro) ----------------------------------
  app.put(
    '/api/group/:id/monetization-settings',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (!planCaps(group).paidMembershipConfig) {
        res.status(403).json({ error: 'pro_required' });
        return;
      }
      try {
        const current = store.getModSettings(groupId);
        const input = parseMonetizationInput(req.body, current);
        const updated = store.updateModSettings(groupId, input);
        // Enabling a contest (or moving its end date) schedules the end
        // job. Disabling needs no job work: the worker re-checks the
        // settings flag and no-ops a stale job.
        const endsAt = updated.inviteContestEndsAt;
        const contestBecameActive =
          updated.inviteContestEnabled &&
          endsAt !== null &&
          (!current.inviteContestEnabled ||
            current.inviteContestEndsAt !== endsAt);
        if (contestBecameActive && endsAt !== null) {
          store.addJob({
            kind: 'invite_contest_end',
            targetId: groupId,
            groupId,
            runAt: endsAt,
          });
        }
        res.json(updated);
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // --- own membership status (member) ---------------------------------------
  app.get(
    '/api/group/:id/membership',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireMember(req, res, groupId);
      if (!valid) return;
      res.json(membershipStatus(store, groupId, valid.user.id));
    }),
  );

  // --- buy a membership (member) --------------------------------------------
  app.post(
    '/api/group/:id/membership/buy',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireMember(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      const settings = store.getModSettings(groupId);
      if (!settings.paidMembershipEnabled) {
        res.status(403).json({ error: 'generic' });
        return;
      }
      if (membershipStatus(store, groupId, valid.user.id).active) {
        res.status(409).json({ error: 'already_member' });
        return;
      }
      if (!config.botToken) {
        res.status(503).json({ error: 'payment_failed' });
        return;
      }
      const payload = membershipPayload(groupId, valid.user.id);
      // The payment row is `issued` with empty period fields; activation
      // (in the bot's successful_payment handler) fills them in. The
      // payload is stored on the row so pre-checkout can verify it.
      store.addPayment({
        groupId,
        payerUserId: valid.user.id,
        amountStars: settings.membershipPriceStars,
        chargeId: '',
        periodStartAt: '',
        periodEndAt: '',
        status: 'issued',
        payload,
      });
      try {
        const invoiceLink = await createStarsInvoice(
          config.botToken,
          `Admin Tools Membership — ${group.title}`,
          t(group.defaultLanguage, 'membership.invoiceDescription', {
            group: group.title,
            days: settings.membershipDays,
          }),
          payload,
          settings.membershipPriceStars,
        );
        res.json({ invoiceLink });
      } catch (err) {
        console.error('[admin-tools] createInvoiceLink failed:', err);
        res.status(502).json({ error: 'payment_failed' });
      }
    }),
  );

  // --- revoke a membership (admin) -------------------------------------------
  // Marks the membership expired; does NOT remove the user from the group.
  app.post(
    '/api/group/:id/membership/revoke',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      try {
        const userId = asInt(req.body?.userId);
        if (userId === null) throw invalidInput();
        if (!revokeMembership(store, groupId, userId)) throw notFound();
        res.json({ ok: true });
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // --- invite leaderboard (admin, FREE) ---------------------------------------
  app.get(
    '/api/group/:id/invites',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      res.json(inviteLeaderboard(store, groupId));
    }),
  );

  // --- end the invite contest now (admin, Pro) --------------------------------
  app.post(
    '/api/group/:id/invite-contest/end',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      const group = store.getGroup(groupId);
      if (!group) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      if (!planCaps(group).inviteContest) {
        res.status(403).json({ error: 'pro_required' });
        return;
      }
      const result = await endInviteContest(store, api, groupId, {
        actorUserId: valid.user.id,
      });
      if (!result.ended) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      res.json({ winners: result.winners });
    }),
  );
}
