/**
 * Routes for tools 1, 2 and 7 (anti-spam, welcome & rules, FAQ +
 * moderation log). Registered via `registerModRoutes(app, ctx)` in the
 * marked mount block in app.ts. Thin handlers: validation here,
 * moderation logic in server/src/mod.ts, storage in the Store.
 *
 * Auth: every route needs x-telegram-init-data; admin routes use
 * requireAdmin, member routes requireMember (RouteContext).
 */
import type { Response } from 'express';
import type { ModSettingsRow } from '../../../src/shared/types.js';
import type { AuthedRequest, RouteContext } from '../routeContext.js';
import { removePendingVerification, hasPendingVerification } from '../pendingVerifications.js';
import { FULL_PERMISSIONS } from '../mod.js';
import { ApiError, invalidInput, notFound, planCaps } from '../services.js';
import type { Store } from '../store.js';

const MOD_LOG_LIMIT = 100;

function asBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function asIntInRange(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function asText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  if (value.length > max) return null;
  return value;
}

/**
 * Validate a PUT /mod-settings body. Only fields present in the body
 * are validated and patched (partial update); unknown fields are
 * ignored. Limits are exactly the plan's §5: grace 0–168 h, floodMax
 * 1–50, window 5–300 s, warnThreshold 1–10, warnAction mute|ban|kick,
 * muteMinutes 1–10080, bannedWords ≤100 entries of 1–64 chars,
 * welcomeText ≤1000 chars, rulesText ≤2000 chars.
 */
export function parseModSettingsPatch(body: unknown): Partial<ModSettingsRow> {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  const patch: Partial<ModSettingsRow> = {};

  const boolField = (name: string, key: keyof ModSettingsRow): void => {
    if (b[name] === undefined) return;
    const v = asBool(b[name]);
    if (v === null) throw invalidInput();
    (patch as Record<string, unknown>)[key] = v;
  };
  boolField('antiSpamEnabled', 'antiSpamEnabled');
  boolField('verifyNewMembers', 'verifyNewMembers');
  boolField('restrictLinksNewMembers', 'restrictLinksNewMembers');
  boolField('welcomeEnabled', 'welcomeEnabled');
  boolField('faqEnabled', 'faqEnabled');
  boolField('lockdown', 'lockdown');

  const intField = (name: string, key: keyof ModSettingsRow, min: number, max: number): void => {
    if (b[name] === undefined) return;
    const v = asIntInRange(b[name], min, max);
    if (v === null) throw invalidInput();
    (patch as Record<string, unknown>)[key] = v;
  };
  intField('newMemberGraceHours', 'newMemberGraceHours', 0, 168);
  intField('floodMaxMessages', 'floodMaxMessages', 1, 50);
  intField('floodWindowSeconds', 'floodWindowSeconds', 5, 300);
  intField('warnThreshold', 'warnThreshold', 1, 10);
  intField('muteMinutes', 'muteMinutes', 1, 10080);

  if (b.warnAction !== undefined) {
    if (b.warnAction !== 'mute' && b.warnAction !== 'ban' && b.warnAction !== 'kick') {
      throw invalidInput();
    }
    patch.warnAction = b.warnAction;
  }

  if (b.bannedWords !== undefined) {
    if (!Array.isArray(b.bannedWords) || b.bannedWords.length > 100) throw invalidInput();
    const words: string[] = [];
    for (const w of b.bannedWords) {
      if (typeof w !== 'string') throw invalidInput();
      const trimmed = w.trim();
      if (!trimmed || trimmed.length > 64) throw invalidInput();
      words.push(trimmed);
    }
    patch.bannedWords = words;
  }

  if (b.welcomeText !== undefined) {
    const v = asText(b.welcomeText, 1000);
    if (v === null) throw invalidInput();
    patch.welcomeText = v;
  }
  if (b.rulesText !== undefined) {
    const v = asText(b.rulesText, 2000);
    if (v === null) throw invalidInput();
    patch.rulesText = v;
  }

  return patch;
}

export interface ParsedFaqInput {
  keywords: string[];
  reply: string;
}

/** FAQ create validation (§5): 1–5 keywords of 1–64 chars, reply 1–1000 chars. */
export function parseFaqInput(body: unknown): ParsedFaqInput {
  if (typeof body !== 'object' || body === null) throw invalidInput();
  const b = body as Record<string, unknown>;
  if (!Array.isArray(b.keywords) || b.keywords.length < 1 || b.keywords.length > 5) {
    throw invalidInput();
  }
  const keywords: string[] = [];
  for (const k of b.keywords) {
    if (typeof k !== 'string') throw invalidInput();
    const trimmed = k.trim();
    if (!trimmed || trimmed.length > 64) throw invalidInput();
    keywords.push(trimmed);
  }
  const reply = typeof b.reply === 'string' ? b.reply.trim() : '';
  if (!reply || reply.length > 1000) throw invalidInput();
  return { keywords, reply };
}

function requireGroup(store: Store, groupId: number, res: Response): boolean {
  if (!store.getGroup(groupId)) {
    res.status(404).json({ error: 'not_found' });
    return false;
  }
  return true;
}

export function registerModRoutes(app: import('express').Express, ctx: RouteContext): void {
  const { store, api } = ctx;
  const ah = ctx.asyncHandler;

  // --- mod settings ------------------------------------------------------
  app.get(
    '/api/group/:id/mod-settings',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      res.json(store.getModSettings(groupId));
    }),
  );

  app.put(
    '/api/group/:id/mod-settings',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      try {
        const patch = parseModSettingsPatch(req.body);
        const updated = store.updateModSettings(groupId, patch);
        store.addModLog({
          groupId,
          actorUserId: valid.user.id,
          action: 'mod_settings_updated',
          targetUserId: null,
          detail: Object.keys(patch).join(','),
        });
        res.json(updated);
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // --- lockdown ----------------------------------------------------------
  app.post(
    '/api/group/:id/lockdown',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      const enabled = asBool((req.body as Record<string, unknown> | null)?.enabled);
      if (enabled === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const updated = store.updateModSettings(groupId, { lockdown: enabled });
      store.addModLog({
        groupId,
        actorUserId: valid.user.id,
        action: enabled ? 'lockdown_enabled' : 'lockdown_disabled',
        targetUserId: null,
        detail: '',
      });
      res.json(updated);
    }),
  );

  // --- verify ------------------------------------------------------------
  // Lifts the new-member send restriction for the caller. No-op with
  // verified:false when the caller was never restricted for
  // verification (tracked in the in-memory pending-verifications set —
  // see pendingVerifications.ts). Restoring full permissions also
  // lifts any mute the bot itself applied, so verify is only
  // meaningful while the pending entry exists.
  app.post(
    '/api/group/:id/verify',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireMember(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      const userId = valid.user.id;
      if (!hasPendingVerification(groupId, userId)) {
        res.json({ verified: false });
        return;
      }
      removePendingVerification(groupId, userId);
      try {
        await api.restrictChatMember(groupId, userId, FULL_PERMISSIONS);
      } catch {
        // Telegram rejected the unrestrict (e.g. the user left, or an
        // admin already unrestrained them): the pending entry is
        // already cleared, so report success — there is nothing left
        // for the member to do.
      }
      store.addModLog({
        groupId,
        actorUserId: userId,
        action: 'member_verified',
        targetUserId: userId,
        detail: '',
      });
      res.json({ verified: true });
    }),
  );

  // --- rules ---------------------------------------------------------------
  app.get(
    '/api/group/:id/rules',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireMember(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      res.json({ rulesText: store.getModSettings(groupId).rulesText });
    }),
  );

  // --- moderation log ------------------------------------------------------
  app.get(
    '/api/group/:id/mod-log',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      res.json({ entries: store.listModLog(groupId, MOD_LOG_LIMIT) });
    }),
  );

  // --- FAQ -----------------------------------------------------------------
  app.get(
    '/api/group/:id/faq',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      res.json({ rules: store.listFaqRules(groupId) });
    }),
  );

  app.post(
    '/api/group/:id/faq',
    ah(async (req: AuthedRequest, res: Response) => {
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
      try {
        const input = parseFaqInput(req.body);
        // Free plan: max 10 rules per group; Pro: unlimited (PLAN_CAPS).
        const limit = planCaps(group).faqRulesLimit;
        if (store.listFaqRules(groupId).length >= limit) {
          throw new ApiError('pro_required', 403);
        }
        const id = store.createFaqRule({
          groupId,
          keywords: input.keywords,
          reply: input.reply,
          createdBy: valid.user.id,
        });
        const rule = store.listFaqRules(groupId).find((r) => r.id === id);
        if (!rule) throw notFound();
        res.status(201).json(rule);
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  app.delete(
    '/api/group/:id/faq/:ruleId',
    ah(async (req: AuthedRequest, res: Response) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      if (!requireGroup(store, groupId, res)) return;
      const ruleId = Number(req.params.ruleId);
      if (!Number.isInteger(ruleId)) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const rule = store.listFaqRules(groupId).find((r) => r.id === ruleId);
      if (!rule) {
        res.status(404).json({ error: 'not_found' });
        return;
      }
      store.deleteFaqRule(ruleId);
      res.json({ ok: true });
    }),
  );
}
