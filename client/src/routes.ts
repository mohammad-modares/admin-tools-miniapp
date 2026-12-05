/**
 * Tiny hash-free router: the route comes from the URL the Mini App was
 * opened with — `?groupId=` for the dashboard, `?tool=giveaway:<id>` /
 * `poll:<id>` / `event:<id>` for a tool deep link, `/r/:token` for a
 * public result page — and from in-app navigation after that.
 */

export type ToolKind = 'giveaway' | 'poll' | 'event';

export type Route =
  | { view: 'none' }
  | { view: 'dashboard'; groupId: number }
  | { view: 'tool'; kind: ToolKind; id: number }
  | { view: 'create-giveaway'; groupId: number }
  | { view: 'create-poll'; groupId: number }
  | { view: 'create-event'; groupId: number }
  | { view: 'subscription'; groupId: number }
  | { view: 'public'; token: string };

function parseGroupId(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

export function parseInitialRoute(): Route {
  const path = window.location.pathname;
  const publicMatch = path.match(/^\/r\/([A-Za-z0-9_-]+)\/?$/);
  if (publicMatch) return { view: 'public', token: publicMatch[1] };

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
