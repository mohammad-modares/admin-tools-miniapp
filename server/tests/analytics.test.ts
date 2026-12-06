import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import type { Store } from '../src/store.js';
import { ADMIN, FakeTelegramApi, USER2, USER3, USER4, makeGroup, tempStore } from './helpers.js';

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

/** 'YYYY-MM-DD' (UTC) for `daysBack` days before today. */
function dayOffset(daysBack: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysBack);
  return d.toISOString().slice(0, 10);
}

const PRO_GROUP = makeGroup({
  plan: 'pro',
  subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
});
const FREE_GROUP = makeGroup({ id: -200, title: 'Free Group' });

let store: Store;
let cleanup: () => void;
let api: FakeTelegramApi;
let base: string;
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function req(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { status: res.status, body: { _raw: text } };
  }
}

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(PRO_GROUP);
  store.upsertGroup(FREE_GROUP);
  for (const u of [ADMIN, USER2, USER3, USER4]) store.upsertUser(u);
  const app = createApp(testConfig(), store, { telegramApi: api });
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await stop();
  cleanup();
});

async function stop() {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

describe('GET /api/group/:id/analytics', () => {
  it('returns the analytics response for a Pro group (7-day default)', async () => {
    const today = dayOffset(0);
    const yesterday = dayOffset(1);
    // USER2: 3 messages today (hour 10) + 1 yesterday; USER3: 1 today.
    store.incrementMessageCount(-100, USER2.id, today, 10);
    store.incrementMessageCount(-100, USER2.id, today, 10);
    store.incrementMessageCount(-100, USER2.id, today, 10);
    store.incrementMessageCount(-100, USER2.id, yesterday, 22);
    store.incrementMessageCount(-100, USER3.id, today, 10);
    // USER4 messaged 10 days ago: outside the 7-day window, so inactive.
    store.incrementMessageCount(-100, USER4.id, dayOffset(10), 5);
    // Two invites in the window, one 40 days ago (outside it).
    store.recordInvite(-100, USER2.id, 10, new Date().toISOString());
    store.recordInvite(-100, USER2.id, 11, new Date().toISOString());
    store.recordInvite(
      -100,
      USER2.id,
      12,
      new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
    );

    const { status, body } = await req('/api/group/-100/analytics');
    expect(status).toBe(200);
    const perDay = body.messagesPerDay as Array<{ day: string; count: number }>;
    expect(perDay).toHaveLength(7);
    expect(perDay[perDay.length - 1]).toEqual({ day: today, count: 4 });
    expect(perDay[perDay.length - 2]).toEqual({ day: yesterday, count: 1 });
    expect(perDay[0].count).toBe(0); // zero-filled
    const top = body.topMembers as Array<{ userId: number; firstName: string; count: number }>;
    expect(top).toEqual([
      { userId: USER2.id, firstName: 'User Two', count: 4 },
      { userId: USER3.id, firstName: 'User Three', count: 1 },
    ]);
    const busy = body.busyHours as Array<{ hour: number; count: number }>;
    expect(busy).toHaveLength(24);
    expect(busy.find((h) => h.hour === 10)).toEqual({ hour: 10, count: 4 });
    expect(busy.find((h) => h.hour === 22)).toEqual({ hour: 22, count: 1 });
    const inactive = body.inactive as Array<{ userId: number; firstName: string; lastActiveAt: string }>;
    expect(inactive.map((m) => m.userId)).toEqual([USER4.id]);
    // Invites only: 2 in-window, the 40-day-old one is not counted.
    expect(body.membersJoined).toBe(2);
  });

  it('days=30 returns 30 per-day entries', async () => {
    const { status, body } = await req('/api/group/-100/analytics?days=30');
    expect(status).toBe(200);
    expect((body.messagesPerDay as unknown[])).toHaveLength(30);
    expect((body.busyHours as unknown[])).toHaveLength(24);
    expect(body.membersJoined).toBe(0);
  });

  it('rejects other day windows', async () => {
    expect((await req('/api/group/-100/analytics?days=14')).status).toBe(400);
    expect((await req('/api/group/-100/analytics?days=abc')).status).toBe(400);
    const bad = await req('/api/group/-100/analytics?days=14');
    expect(bad.body.error).toBe('invalid_input');
  });

  it('free groups get 403 pro_required', async () => {
    const { status, body } = await req('/api/group/-200/analytics');
    expect(status).toBe(403);
    expect(body.error).toBe('pro_required');
  });

  it('unknown group is 404', async () => {
    const { status, body } = await req('/api/group/-999/analytics');
    expect(status).toBe(404);
    expect(body.error).toBe('not_found');
  });
});
