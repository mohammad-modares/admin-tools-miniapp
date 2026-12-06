/**
 * Tiny hash-free router: the route comes from the URL the Mini App was
 * opened with — `?groupId=` for the dashboard, `?tool=giveaway:<id>` /
 * `poll:<id>` / `event:<id>` for a tool deep link, `/r/:token` for a
 * public result page — and from in-app navigation after that.
 *
 * Group messages link to the app with a t.me `?startapp=` deep link
 * (a `web_app` button is illegal in group messages), so the router also
 * reads the `start_param` Telegram passes for those links:
 * `poll_12` / `giveaway_3` / `event_5` open the tool view,
 * `group_-100...` opens that group's dashboard,
 * `verify_-100...` opens the member-verification view for that group.
 * `membership_-100...` opens the paid-membership view for that group.
 */

import { telegramStartParam } from './lib/telegram';

export type ToolKind = 'giveaway' | 'poll' | 'event';

export type Route =
  | { view: 'none' }
  | { view: 'dashboard'; groupId: number }
  | { view: 'tool'; kind: ToolKind; id: number; publishWarning?: boolean }
  | { view: 'create-giveaway'; groupId: number }
  | { view: 'create-poll'; groupId: number }
  | { view: 'create-event'; groupId: number }
  | { view: 'subscription'; groupId: number }
  | { view: 'mod-settings'; groupId: number }
  | { view: 'faq'; groupId: number }
  | { view: 'mod-log'; groupId: number }
  | { view: 'verify'; groupId: number }
  | { view: 'analytics'; groupId: number }
  | { view: 'scheduled'; groupId: number }
  | { view: 'membership'; groupId: number }
  | { view: 'invites'; groupId: number }
  | { view: 'public'; token: string };

function parseGroupId(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

/**
 * Parse a `start_param` value (`poll_12`, `giveaway_3`, `event_5`,
 * `group_-100...`, `verify_-100...`). Returns null for anything
 * `group_-100...`, `membership_-100...`). Returns null for anything
 * unrecognized — the caller then falls back to the legacy `?tool=` /
 * `?groupId=` params.
 */
export function parseStartParam(raw: string | null | undefined): Route | null {
  if (!raw) return null;
  const tool = raw.match(/^(giveaway|poll|event)_(\d+)$/);
  if (tool) {
    return { view: 'tool', kind: tool[1] as ToolKind, id: Number(tool[2]) };
  }
  const membership = raw.match(/^membership_(-?\d+)$/);
  if (membership) {
    const groupId = Number(membership[1]);
    if (groupId !== 0) return { view: 'membership', groupId };
  }
  const group = raw.match(/^group_(-?\d+)$/);
  if (group) {
    const groupId = Number(group[1]);
    if (groupId !== 0) return { view: 'dashboard', groupId };
  }
  const verify = raw.match(/^verify_(-?\d+)$/);
  if (verify) {
    const groupId = Number(verify[1]);
    if (groupId !== 0) return { view: 'verify', groupId };
  }
  return null;
}

export function parseInitialRoute(): Route {
  const path = window.location.pathname;
  const publicMatch = path.match(/^\/r\/([A-Za-z0-9_-]+)\/?$/);
  if (publicMatch) return { view: 'public', token: publicMatch[1] };

  // t.me deep links (?startapp=...) come first: they are what group
  // messages use now.
  const fromStartParam = parseStartParam(telegramStartParam());
  if (fromStartParam) return fromStartParam;

  const params = new URLSearchParams(window.location.search);
  const tool = params.get('tool');
  if (tool) {
    const m = tool.match(/^(giveaway|poll|event):(\d+)$/);
    if (m) {
      return {
        view: 'tool',
        kind: m[1] as ToolKind,
        id: Number(m[2]),
      };
    }
  }
  const groupId = parseGroupId(params.get('groupId'));
  if (groupId !== null) return { view: 'dashboard', groupId };
  return { view: 'none' };
}

/** The dashboard URL for a group (used for the Back navigation). */
export function dashboardRoute(groupId: number): Route {
  return { view: 'dashboard', groupId };
}
