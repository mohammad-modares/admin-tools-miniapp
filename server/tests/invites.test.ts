/**
 * Invite & referral tracking (tool 6): leaderboard, contest end
 * (top 3 + group post + mod log + contest disabled), and the worker
 * re-check that no-ops a stale contest-end job (disabled contest, or
 * an end date moved after the job was scheduled).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import { endInviteContest } from '../src/invites.js';
import type { Store } from '../src/store.js';
import { runDueJobs } from '../src/worker.js';
import {
  ADMIN,
  FakeTelegramApi,
  futureIso,
  makeGroup,
  tempStore,
  USER2,
  USER3,
  USER4,
} from './helpers.js';

const GROUP_ID = -100123;

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 0,
    botToken: '',
    publicUrl: 'http://localhost:3000',
    corsOrigins: [],
    adminUserIds: [],
    devBypassAuth: true,
    webhookSecret: '',
    runBot: false,
    webAppUrl: 'https://example.invalid',
    cronSecret: 'test-secret',
    ...overrides,
  };
}

let store: Store;
let cleanup: () => void;
let api: FakeTelegramApi;
let base: string;
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function start() {
  const app = createApp(testConfig(), store, { telegramApi: api });
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
}

async function stop() {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

async function req(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { _raw: text };
  }
  return { status: res.status, body };
}

function proGroup(): void {
  store.upsertGroup(
    makeGroup({
      id: GROUP_ID,
      plan: 'pro',
      subscriptionEndsAt: futureIso(60 * 24 * 30),
    }),
  );
}

/** Seed invites: USER2 invited 3, USER3 invited 2, USER4 invited 1, ADMIN invited 1. */
function seedInvites(): void {
  const now = new Date().toISOString();
  let invitee = 1000;
  const invite = (inviter: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      invitee += 1;
      store.recordInvite(GROUP_ID, inviter, invitee, now);
    }
  };
  invite(USER2.id, 3);
  invite(USER3.id, 2);
  invite(USER4.id, 1);
  invite(ADMIN.id, 1);
}

function enableContest(endsAt?: string): void {
  store.updateModSettings(GROUP_ID, {
    inviteContestEnabled: true,
    inviteContestEndsAt: endsAt ?? futureIso(60),
  });
}

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(makeGroup({ id: GROUP_ID }));
  for (const u of [ADMIN, USER2, USER3, USER4]) store.upsertUser(u);
  await start();
});

afterEach(async () => {
  await stop();
  cleanup();
});

describe('GET /api/group/:id/invites', () => {
  it('returns the leaderboard (most invites first) plus contest state', async () => {
    seedInvites();
    enableContest();
    const { status, body } = await req(`/api/group/${GROUP_ID}/invites`);
    expect(status).toBe(200);
    const leaders = body.leaders as Array<{ userId: number; firstName: string; count: number }>;
    expect(leaders.map((l) => [l.userId, l.count])).toEqual([
      [USER2.id, 3],
      [USER3.id, 2],
      // Tie at 1 breaks by user id ascending (store ordering).
      [ADMIN.id, 1],
      [USER4.id, 1],
    ]);
    expect(leaders[0].firstName).toBe('User Two');
    const contest = body.contest as { enabled: boolean; endsAt: string | null };
    expect(contest.enabled).toBe(true);
    expect(contest.endsAt).not.toBeNull();
  });

  it('reports a disabled contest when none is running', async () => {
    const { status, body } = await req(`/api/group/${GROUP_ID}/invites`);
    expect(status).toBe(200);
    expect(body.leaders).toEqual([]);
    expect(body.contest).toEqual({ enabled: false, endsAt: null });
  });
});

describe('POST /api/group/:id/invite-contest/end', () => {
  it('403 pro_required on a free group', async () => {
    enableContest();
    const { status, body } = await req(`/api/group/${GROUP_ID}/invite-contest/end`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(403);
    expect(body.error).toBe('pro_required');
  });

  it('ends the contest: top 3 posted, logged, contest disabled', async () => {
    proGroup();
    seedInvites();
    enableContest();
    const { status, body } = await req(`/api/group/${GROUP_ID}/invite-contest/end`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(200);
    const winners = body.winners as Array<{ userId: number; firstName: string; count: number }>;
    expect(winners.map((w) => [w.userId, w.count])).toEqual([
      [USER2.id, 3],
      [USER3.id, 2],
      // Tie at 1 breaks by user id ascending: ADMIN (1) beats USER4 (4).
      [ADMIN.id, 1],
    ]);
    // Result message posted in the group, naming the top inviters.
    const posted = api.sent.find((m) => m.chatId === GROUP_ID);
    expect(posted).toBeDefined();
    expect(posted!.text).toContain('User Two');
    expect(posted!.text).toContain('User Three');
    // Contest disabled afterwards; the end is in the mod log.
    expect(store.getModSettings(GROUP_ID).inviteContestEnabled).toBe(false);
    expect(store.getModSettings(GROUP_ID).inviteContestEndsAt).toBeNull();
    const log = store.listModLog(GROUP_ID, 10);
    expect(log.some((e) => e.action === 'invite_contest_end')).toBe(true);
  });

  it('400 when no contest is running', async () => {
    proGroup();
    const { status, body } = await req(`/api/group/${GROUP_ID}/invite-contest/end`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(400);
    expect(body.error).toBe('invalid_input');
  });
});

describe('endInviteContest worker re-check', () => {
  it('no-ops when the contest was disabled after the job was scheduled', async () => {
    seedInvites();
    const endsAt = futureIso(60);
    enableContest(endsAt);
    store.addJob({
      kind: 'invite_contest_end',
      targetId: GROUP_ID,
      groupId: GROUP_ID,
      runAt: endsAt,
    });
    // Admin disables the contest before the job runs.
    store.updateModSettings(GROUP_ID, {
      inviteContestEnabled: false,
      inviteContestEndsAt: null,
    });
    await runDueJobs(store, api, { now: new Date(endsAt) });
    expect(api.sent.filter((m) => m.chatId === GROUP_ID)).toHaveLength(0);
    expect(store.listModLog(GROUP_ID, 10)).toHaveLength(0);
  });

  it('no-ops when the end date moved after the job was scheduled', async () => {
    seedInvites();
    const oldEndsAt = futureIso(60);
    enableContest(oldEndsAt);
    store.addJob({
      kind: 'invite_contest_end',
      targetId: GROUP_ID,
      groupId: GROUP_ID,
      runAt: oldEndsAt,
    });
    // Admin moves the contest end later; a fresh job would be created
    // for the new date — the stale job must not end it early.
    const newEndsAt = futureIso(60 * 24);
    store.updateModSettings(GROUP_ID, { inviteContestEndsAt: newEndsAt });
    await runDueJobs(store, api, { now: new Date(oldEndsAt) });
    expect(api.sent.filter((m) => m.chatId === GROUP_ID)).toHaveLength(0);
    expect(store.getModSettings(GROUP_ID).inviteContestEnabled).toBe(true);
    expect(store.listModLog(GROUP_ID, 10)).toHaveLength(0);
  });

  it('ends the contest when the job fires on schedule', async () => {
    seedInvites();
    const endsAt = futureIso(60);
    enableContest(endsAt);
    store.addJob({
      kind: 'invite_contest_end',
      targetId: GROUP_ID,
      groupId: GROUP_ID,
      runAt: endsAt,
    });
    await runDueJobs(store, api, { now: new Date(endsAt) });
    expect(store.getModSettings(GROUP_ID).inviteContestEnabled).toBe(false);
    expect(api.sent.some((m) => m.chatId === GROUP_ID)).toBe(true);
    expect(store.listModLog(GROUP_ID, 10).some((e) => e.action === 'invite_contest_end')).toBe(
      true,
    );
  });

  it('endInviteContest returns ended=false with no contest configured', async () => {
    const result = await endInviteContest(store, api, GROUP_ID);
    expect(result).toEqual({ ended: false, winners: [] });
  });
});
