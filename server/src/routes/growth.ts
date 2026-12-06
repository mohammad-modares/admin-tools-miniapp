/**
 * Growth routes (tools 3 + 4 — both Pro): analytics and scheduled
 * announcements.
 *
 * Mounted by app.ts as `registerGrowthRoutes(app, ctx)` — one import +
 * one call in the marked mount block. All routes are admin-only and
 * Pro-gated: free groups get 403 `pro_required` (error code already
 * exists; see `errors.proRequired`).
 */
import type express from 'express';
import type { AnalyticsResponse, GroupRow } from '../../../src/shared/types.js';
import type { RouteContext } from '../routeContext.js';
import { buildAnalytics } from '../analytics.js';
import { cancelScheduledPost, createScheduledPost, parseScheduledPostInput } from '../scheduled.js';
import { ApiError, planCaps } from '../services.js';

type ProFeature = 'analytics' | 'scheduledPosts';

/**
 * Load the group (404 when unknown) and enforce the Pro cap for the
 * feature (403 `pro_required` on free groups). Call after requireAdmin.
 */
function requireProGroup(
  ctx: RouteContext,
  groupId: number,
  feature: ProFeature,
): GroupRow {
  const group = ctx.store.getGroup(groupId);
  if (!group) throw new ApiError('not_found', 404);
  if (!planCaps(group)[feature]) {
    throw new ApiError('pro_required', 403);
  }
  return group;
}

export function registerGrowthRoutes(app: express.Express, ctx: RouteContext): void {
  // GET /api/group/:id/analytics?days=7|30 (admin, Pro)
  app.get(
    '/api/group/:id/analytics',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      try {
        requireProGroup(ctx, groupId, 'analytics');
        const rawDays = req.query.days;
        const days = rawDays === undefined ? 7 : Number(rawDays);
        if (days !== 7 && days !== 30) {
          res.status(400).json({ error: 'invalid_input' });
          return;
        }
        const body: AnalyticsResponse = buildAnalytics(ctx.store, groupId, days);
        res.json(body);
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // POST /api/group/:id/scheduled-posts (admin, Pro)
  app.post(
    '/api/group/:id/scheduled-posts',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      try {
        requireProGroup(ctx, groupId, 'scheduledPosts');
        const input = parseScheduledPostInput(req.body);
        const row = createScheduledPost(ctx.store, groupId, valid.user.id, input);
        res.status(201).json(row);
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // GET /api/group/:id/scheduled-posts (admin, Pro)
  app.get(
    '/api/group/:id/scheduled-posts',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      try {
        requireProGroup(ctx, groupId, 'scheduledPosts');
        res.json({ posts: ctx.store.listScheduledPosts(groupId) });
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );

  // DELETE /api/group/:id/scheduled-posts/:postId (admin, Pro) — marks
  // the post cancelled; the worker skips cancelled jobs. Idempotent.
  app.delete(
    '/api/group/:id/scheduled-posts/:postId',
    ctx.asyncHandler(async (req, res) => {
      const groupId = ctx.parseGroupId(req);
      if (groupId === null) {
        res.status(400).json({ error: 'invalid_input' });
        return;
      }
      const valid = await ctx.requireAdmin(req, res, groupId);
      if (!valid) return;
      try {
        requireProGroup(ctx, groupId, 'scheduledPosts');
        const postId = Number(req.params.postId);
        if (!Number.isInteger(postId)) {
          res.status(400).json({ error: 'invalid_input' });
          return;
        }
        cancelScheduledPost(ctx.store, groupId, postId);
        res.json({ ok: true });
      } catch (err) {
        ctx.handleServiceError(err, res);
      }
    }),
  );
}
