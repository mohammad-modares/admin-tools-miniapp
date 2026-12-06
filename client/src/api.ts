/**
 * API client — talks to the Admin Tools server with exactly the contract
 * in CONTRACT.md.
 *
 * Base URL: same-origin by default (the Mini App can be served from the
 * same origin as the API). When the client is deployed separately
 * (e.g. Netlify static hosting + Render API server), set VITE_API_URL at
 * build time to the server's public URL — it is baked into the build.
 *
 * Auth: Telegram WebApp initData is sent as `x-telegram-init-data` on
 * every mutating/authenticated request when present. The public result
 * endpoint (`GET /r/:token`) needs no auth and is called without it.
 * Without initData (dev preview outside Telegram) the header is omitted
 * and the server's DEV_BYPASS_AUTH flag decides.
 */
import { telegramInitData } from './lib/telegram';
import type {
  AnalyticsResponse,
  CreateEventRequest,
  CreateGiveawayRequest,
  CreatePollRequest,
  DashboardResponse,
  EventDetail,
  EventRow,
  FaqListResponse,
  FaqRuleRow,
  GiveawayDetail,
  GiveawayRow,
  GroupRow,
  InviteLeaderboardResponse,
  MembershipStatus,
  ModLogResponse,
  ModSettingsRow,
  MyGroupsResponse,
  PollDetail,
  PollRow,
  RsvpChoice,
  ScheduledPostRow,
  SubscriptionResponse,
} from '../../src/shared/types.js';
import type { LanguageCode } from '../../src/shared/languages.js';

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(
  /\/$/,
  '',
);

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, code?: string, message?: string) {
    super(message ?? code ?? `API error ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions extends Omit<RequestInit, 'headers'> {
  timeoutMs?: number;
  /** Send the x-telegram-init-data header (default true; false for /r/:token). */
  auth?: boolean;
}

async function request<T>(
  path: string,
  options?: RequestOptions,
): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const { timeoutMs, auth = true, ...fetchOptions } = options ?? {};
  if (auth) {
    const initData = telegramInitData();
    if (initData) headers['x-telegram-init-data'] = initData;
  }

  // Bound how long a request may hang. Without this, a stalled call
  // (Render free-tier cold start, flaky network) leaves the app in a
  // loading state forever with no feedback and no way to retry.
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let signal = fetchOptions.signal;
  if (timeoutMs) {
    const controller = new AbortController();
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    signal = controller.signal;
  }

  let res: Response;
  try {
    res = await fetch(API_BASE + path, { ...fetchOptions, headers, signal });
  } catch {
    // User-facing text comes from the caller's localized strings via
    // err.code === 'network'; no message is hardcoded here.
    throw new ApiError(0, 'network');
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }

  if (!res.ok) {
    let code: string | undefined;
    try {
      const body: unknown = await res.json();
      if (body && typeof body === 'object' && 'error' in body) {
        const err = (body as { error: unknown }).error;
        if (typeof err === 'string') code = err;
      }
    } catch {
      /* Non-JSON error body — ignore. */
    }
    throw new ApiError(res.status, code);
  }

  // 200 with an empty body is fine.
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/**
 * Download a CSV export (admin, Pro only) with the initData header and
 * trigger a browser save. The server returns `text/csv`; a plain link
 * could not carry the auth header.
 */
async function downloadCsv(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  const initData = telegramInitData();
  if (initData) headers['x-telegram-init-data'] = initData;
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { headers, signal: AbortSignal.timeout(60_000) });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (!res.ok) {
    let code: string | undefined;
    try {
      const body: unknown = await res.json();
      if (body && typeof body === 'object' && 'error' in body) {
        const err = (body as { error: unknown }).error;
        if (typeof err === 'string') code = err;
      }
    } catch {
      /* Non-JSON error body — ignore. */
    }
    throw new ApiError(res.status, code);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Public result payload (GET /r/:token) — display names only, no numeric ids.
// The contract fixes the field names; the per-kind payloads are optional
// because only the kind's own fields are present in each response.
// ---------------------------------------------------------------------------

export interface PublicResult {
  kind: 'giveaway' | 'poll' | 'event';
  title: string;
  status: string;
  commitmentHash?: string | null;
  listHash?: string | null;
  revealedSeed?: string | null;
  cancelReason?: string | null;
  winners?: Array<{ firstName: string }>;
  reserves?: Array<{ firstName: string }>;
  results?: Array<{ option: string; votes: number; pct?: number }>;
  /** Poll only: total votes, and (after close) the correct answer + leaderboard. */
  totalVotes?: number;
  correctOption?: number | null;
  explanation?: string | null;
  leaderboard?: Array<{ firstName: string; points: number }> | null;
  attendees?: Array<{ firstName: string; status: string }>;
  branding: boolean;
}

/** What the server stores about the caller (bot /mydata summary). */
export interface MeDataResponse {
  summary?: string;
  counts?: Record<string, number>;
}

export interface RsvpResponse extends EventDetail {
  /** Present when the RSVP landed on the waitlist instead of `coming`. */
  waitlisted?: boolean;
  waitlistPosition?: number;
}

export const api = {
  /** A 60 s bound covers a Render free-tier cold start (~50 s). */
  dashboard: (groupId: number, timeoutMs = 60_000): Promise<DashboardResponse> =>
    request<DashboardResponse>(`/api/dashboard?groupId=${groupId}`, { timeoutMs }),

  setGroupLanguage: (groupId: number, language: LanguageCode): Promise<GroupRow> =>
    request<GroupRow>(`/api/group/${groupId}/language`, {
      method: 'POST',
      body: JSON.stringify({ language }),
      timeoutMs: 30_000,
    }),

  subscription: (groupId: number): Promise<SubscriptionResponse> =>
    request<SubscriptionResponse>(`/api/group/${groupId}/subscription`, {
      timeoutMs: 30_000,
    }),

  startTrial: (groupId: number): Promise<SubscriptionResponse> =>
    request<SubscriptionResponse>(`/api/group/${groupId}/trial`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  subscribe: (groupId: number): Promise<{ invoiceLink: string }> =>
    request<{ invoiceLink: string }>(`/api/group/${groupId}/subscribe`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  refund: (groupId: number, chargeId: string): Promise<SubscriptionResponse> =>
    request<SubscriptionResponse>(`/api/group/${groupId}/refund`, {
      method: 'POST',
      body: JSON.stringify({ chargeId }),
      timeoutMs: 30_000,
    }),

  deleteGroup: (groupId: number): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(`/api/group/${groupId}/delete`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  // ---- Giveaways ----

  createGiveaway: (
    groupId: number,
    body: CreateGiveawayRequest,
  ): Promise<GiveawayRow & { published: boolean }> =>
    request<GiveawayRow & { published: boolean }>(`/api/group/${groupId}/giveaways`, {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  giveaway: (id: number): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}`, { timeoutMs: 30_000 }),

  enterGiveaway: (id: number): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}/enter`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  withdrawGiveaway: (id: number): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}/withdraw`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  claimGiveaway: (id: number): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}/claim`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  cancelGiveaway: (id: number, reason: string): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
      timeoutMs: 30_000,
    }),

  runGiveawayEarly: (id: number): Promise<GiveawayDetail> =>
    request<GiveawayDetail>(`/api/giveaways/${id}/run-early`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  // ---- Polls & quizzes ----

  createPoll: (groupId: number, body: CreatePollRequest): Promise<PollRow & { published: boolean }> =>
    request<PollRow & { published: boolean }>(`/api/group/${groupId}/polls`, {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  poll: (id: number): Promise<PollDetail> =>
    request<PollDetail>(`/api/polls/${id}`, { timeoutMs: 30_000 }),

  votePoll: (id: number, choices: number[], answerMs: number): Promise<PollDetail> =>
    request<PollDetail>(`/api/polls/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ choices, answerMs }),
      timeoutMs: 30_000,
    }),

  pollCsv: (id: number): Promise<void> =>
    downloadCsv(`/api/polls/${id}/csv`, `poll-${id}.csv`),

  // ---- Events / RSVP ----

  createEvent: (groupId: number, body: CreateEventRequest): Promise<EventRow & { published: boolean }> =>
    request<EventRow & { published: boolean }>(`/api/group/${groupId}/events`, {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  event: (id: number): Promise<EventDetail> =>
    request<EventDetail>(`/api/events/${id}`, { timeoutMs: 30_000 }),

  rsvpEvent: (id: number, status: RsvpChoice): Promise<RsvpResponse> =>
    request<RsvpResponse>(`/api/events/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ status }),
      timeoutMs: 30_000,
    }),

  cancelEvent: (id: number): Promise<EventRow> =>
    request<EventRow>(`/api/events/${id}/cancel`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  eventCsv: (id: number): Promise<void> =>
    downloadCsv(`/api/events/${id}/csv`, `event-${id}.csv`),

  // ---- Analytics (Pro) ----

  getAnalytics: (groupId: number, days: 7 | 30): Promise<AnalyticsResponse> =>
    request<AnalyticsResponse>(`/api/group/${groupId}/analytics?days=${days}`, {
      timeoutMs: 30_000,
    }),

  // ---- Scheduled announcements (Pro) ----

  createScheduledPost: (
    groupId: number,
    body: { text: string; sendAt: string; pin?: boolean },
  ): Promise<ScheduledPostRow> =>
    request<ScheduledPostRow>(`/api/group/${groupId}/scheduled-posts`, {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  listScheduledPosts: (groupId: number): Promise<{ posts: ScheduledPostRow[] }> =>
    request<{ posts: ScheduledPostRow[] }>(`/api/group/${groupId}/scheduled-posts`, {
      timeoutMs: 30_000,
    }),

  deleteScheduledPost: (groupId: number, postId: number): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(`/api/group/${groupId}/scheduled-posts/${postId}`, {
      method: 'DELETE',
      timeoutMs: 30_000,
    }),

  // ---- Paid membership & invites ----

  /**
   * The group's moderation/monetization settings (admin). The settings
   * form for paid membership reads the current price/duration from here;
   * the monetization PUT below writes them back. The route itself is
   * owned by the mod-settings workstream (SEVEN_TOOLS_PLAN §5).
   */
  getModSettings: (groupId: number): Promise<ModSettingsRow> =>
    request<ModSettingsRow>(`/api/group/${groupId}/mod-settings`, {
      timeoutMs: 30_000,
    }),

  updateMonetizationSettings: (
    groupId: number,
    body: {
      paidMembershipEnabled?: boolean;
      membershipPriceStars?: number;
      membershipDays?: number;
      inviteContestEnabled?: boolean;
      inviteContestEndsAt?: string | null;
    },
  ): Promise<ModSettingsRow> =>
    request<ModSettingsRow>(`/api/group/${groupId}/monetization-settings`, {
      method: 'PUT',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  /** The caller's own membership status in the group. */
  getMembership: (groupId: number): Promise<MembershipStatus> =>
    request<MembershipStatus>(`/api/group/${groupId}/membership`, {
      timeoutMs: 30_000,
    }),

  /** Create a Stars invoice for a membership; returns its payment link. */
  buyMembership: (groupId: number): Promise<{ invoiceLink: string }> =>
    request<{ invoiceLink: string }>(`/api/group/${groupId}/membership/buy`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  revokeMembership: (groupId: number, userId: number): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(`/api/group/${groupId}/membership/revoke`, {
      method: 'POST',
      body: JSON.stringify({ userId }),
      timeoutMs: 30_000,
    }),

  getInvites: (groupId: number): Promise<InviteLeaderboardResponse> =>
    request<InviteLeaderboardResponse>(`/api/group/${groupId}/invites`, {
      timeoutMs: 30_000,
    }),

  endInviteContest: (
    groupId: number,
  ): Promise<{ winners: Array<{ userId: number; firstName: string; count: number }> }> =>
    request<{ winners: Array<{ userId: number; firstName: string; count: number }> }>(
      `/api/group/${groupId}/invite-contest/end`,
      {
        method: 'POST',
        body: '{}',
        timeoutMs: 30_000,
      },
    ),

  // ---- Moderation, welcome & rules, FAQ (tools 1, 2, 7) ----

  updateModSettings: (
    groupId: number,
    body: Partial<Omit<ModSettingsRow, 'groupId'>>,
  ): Promise<ModSettingsRow> =>
    request<ModSettingsRow>(`/api/group/${groupId}/mod-settings`, {
      method: 'PUT',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  setLockdown: (groupId: number, enabled: boolean): Promise<ModSettingsRow> =>
    request<ModSettingsRow>(`/api/group/${groupId}/lockdown`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
      timeoutMs: 30_000,
    }),

  verifyMember: (groupId: number): Promise<{ verified: boolean }> =>
    request<{ verified: boolean }>(`/api/group/${groupId}/verify`, {
      method: 'POST',
      body: '{}',
      timeoutMs: 30_000,
    }),

  getGroupRules: (groupId: number): Promise<{ rulesText: string }> =>
    request<{ rulesText: string }>(`/api/group/${groupId}/rules`, {
      timeoutMs: 30_000,
    }),

  getModLog: (groupId: number): Promise<ModLogResponse> =>
    request<ModLogResponse>(`/api/group/${groupId}/mod-log`, {
      timeoutMs: 30_000,
    }),

  listFaq: (groupId: number): Promise<FaqListResponse> =>
    request<FaqListResponse>(`/api/group/${groupId}/faq`, {
      timeoutMs: 30_000,
    }),

  createFaq: (
    groupId: number,
    body: { keywords: string[]; reply: string },
  ): Promise<FaqRuleRow> =>
    request<FaqRuleRow>(`/api/group/${groupId}/faq`, {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 30_000,
    }),

  deleteFaq: (groupId: number, ruleId: number): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>(`/api/group/${groupId}/faq/${ruleId}`, {
      method: 'DELETE',
      timeoutMs: 30_000,
    }),

  // ---- Me ----

  setMyLanguage: (language: LanguageCode): Promise<{ ok: boolean }> =>
    request<{ ok: boolean }>('/api/me/language', {
      method: 'POST',
      body: JSON.stringify({ language }),
      timeoutMs: 30_000,
    }),

  myData: (): Promise<MeDataResponse> =>
    request<MeDataResponse>('/api/me/data', { timeoutMs: 30_000 }),

  myGroups: (): Promise<MyGroupsResponse> =>
    request<MyGroupsResponse>('/api/me/groups', { timeoutMs: 30_000 }),

  // ---- Public result (no auth header, works outside Telegram) ----

  publicResult: (token: string): Promise<PublicResult> =>
    request<PublicResult>(`/r/${encodeURIComponent(token)}`, {
      auth: false,
      timeoutMs: 30_000,
    }),
};
