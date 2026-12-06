/**
 * RouteContext: the shared plumbing every route module receives.
 *
 * New tools register via route modules (`server/src/routes/*.ts`) so
 * parallel branches do not collide in app.ts — each feature agent adds
 * exactly ONE import + ONE `registerXRoutes(app, ctx)` line in the
 * marked mount block inside `createApp`. Route modules import this file
 * (never app.ts) so there is no import cycle.
 *
 * Route-module signature:
 *   export function registerXRoutes(app: express.Express, ctx: RouteContext): void
 */
import type { NextFunction, Request, Response } from 'express';
import type { ValidatedInitData } from './auth.js';
import type { Config } from './config.js';
import type { TelegramApi } from './services.js';
import type { Store } from './store.js';

export interface AuthedRequest extends Request {
  auth?: ValidatedInitData;
}

export function asyncHandler(
  fn: (req: AuthedRequest, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    fn(req as AuthedRequest, res).catch(next);
  };
}

export interface RouteContext {
  config: Config;
  store: Store;
  api: TelegramApi;
  requireAdmin(
    req: AuthedRequest,
    res: Response,
    groupId: number,
  ): Promise<ValidatedInitData | null>;
  requireMember(
    req: AuthedRequest,
    res: Response,
    groupId: number,
  ): Promise<ValidatedInitData | null>;
  parseGroupId(req: AuthedRequest): number | null;
  handleServiceError(err: unknown, res: Response): void;
  asyncHandler: typeof asyncHandler;
  isDevUser(valid: ValidatedInitData): boolean;
  touchUser(valid: ValidatedInitData): void;
}
