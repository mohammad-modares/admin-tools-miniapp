import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import type { Store } from '../src/store.js';
import { runDueJobs } from '../src/worker.js';
import { ADMIN, FakeTelegramApi, USER2, makeGroup, tempStore } from './helpers.js';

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

function futureIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}

async function createPost(
  groupId = -100,
  overrides: Record<string, unknown> = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  return req(`/api/group/${groupId}/scheduled-posts`, {
    method: 'POST',
    body: JSON.stringify({ text: 'Hello, group!', sendAt: futureIso(60), ...overrides }),
  });
}

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(PRO_GROUP);
  store.upsertGroup(FREE_GROUP);
  for (const u of [ADMIN, USER2]) store.upsertUser(u);
  const app = createApp(testConfig(), store, { telegramApi: api });
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  base = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  cleanup();
});

describe('POST /api/group/:id/scheduled-posts', () => {
  it('creates a pending post and a scheduled_post job at sendAt', async () => {
    const sendAt = futureIso(60);
    const { status, body } = await createPost(-100, { sendAt, pin: true });
    expect(status).toBe(201);
    expect(body.status).toBe('pending');
    expect(body.text).toBe('Hello, group!');
    expect(body.sendAt).toBe(sendAt);
    expect(body.pin).toBe(true);
    expect(body.sentMessageId).toBeNull();
    const id = body.id as number;

    // The job exists, is due at sendAt, and carries the post id.
    const due = store.claimDueJobs(new Date(Date.now() + 61 * 60 * 1000).toISOString(), 10);
    expect(due).toHaveLength(1);
    expect(due[0].kind).toBe('scheduled_post');
    expect(due[0].targetId).toBe(id);
    expect(due[0].groupId).toBe(-100);
    expect(due[0].runAt).toBe(sendAt);
    expect(JSON.parse(due[0].meta ?? '{}').postId).toBe(id);
    store.markJobDone(due[0].id);
    // Not due yet at "now".
    expect(store.claimDueJobs(new Date().toISOString(), 10)).toHaveLength(0);
  });

  it('validates text and sendAt', async () => {
    expect((await createPost(-100, { text: '' })).status).toBe(400);
    expect((await createPost(-100, { text: 'x'.repeat(4001) })).status).toBe(400);
    expect((await createPost(-100, { sendAt: new Date(Date.now() - 1000).toISOString() })).status).toBe(400);
    expect((await createPost(-100, { sendAt: futureIso(31 * 24 * 60) })).status).toBe(400);
    expect((await createPost(-100, { sendAt: 'not-a-date' })).status).toBe(400);
    // Exactly 4000 chars and 30 days out are accepted.
    expect((await createPost(-100, { text: 'x'.repeat(4000), sendAt: futureIso(30 * 24 * 60) })).status).toBe(201);
  });

  it('free groups get 403 pro_required', async () => {
    const { status, body } = await createPost(-200);
    expect(status).toBe(403);
    expect(body.error).toBe('pro_required');
  });
});

describe('GET / DELETE /api/group/:id/scheduled-posts', () => {
  it('lists posts and cancels one (idempotent)', async () => {
    const first = await createPost(-100, { sendAt: futureIso(60) });
    const second = await createPost(-100, { text: 'Second', sendAt: futureIso(120) });
    const id = first.body.id as number;

    const list = await req('/api/group/-100/scheduled-posts');
    expect(list.status).toBe(200);
    const posts = list.body.posts as Array<Record<string, unknown>>;
    expect(posts).toHaveLength(2);
    expect(posts.map((p) => p.text)).toEqual(['Hello, group!', 'Second']);

    const cancelled = await req(`/api/group/-100/scheduled-posts/${id}`, { method: 'DELETE' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toEqual({ ok: true });
    expect(store.getScheduledPost(id)?.status).toBe('cancelled');
    // Cancelling again is still ok.
    expect((await req(`/api/group/-100/scheduled-posts/${id}`, { method: 'DELETE' })).status).toBe(200);

    const after = await req('/api/group/-100/scheduled-posts');
    const remaining = after.body.posts as Array<Record<string, unknown>>;
    expect(remaining.find((p) => p.id === id)?.status).toBe('cancelled');
    expect(remaining.find((p) => p.id === second.body.id)?.status).toBe('pending');
  });

  it('DELETE of an unknown post is 404; free groups get 403', async () => {
    expect((await req('/api/group/-100/scheduled-posts/9999', { method: 'DELETE' })).status).toBe(404);
    expect((await req('/api/group/-200/scheduled-posts', { method: 'GET' })).status).toBe(403);
    expect((await req('/api/group/-200/scheduled-posts/1', { method: 'DELETE' })).status).toBe(403);
  });
});

describe('worker: scheduled_post job', () => {
  it('sends the post once, pins when requested, and never re-sends', async () => {
    const sendAt = new Date(Date.now() + 60 * 1000);
    const created = await createPost(-100, { sendAt: sendAt.toISOString(), pin: true });
    const id = created.body.id as number;

    const stats = await runDueJobs(store, api, { now: new Date(sendAt.getTime() + 1000) });
    expect(stats.processed).toBe(1);
    expect(stats.errors).toEqual([]);
    expect(api.sent).toHaveLength(1);
    expect(api.sent[0]).toEqual({ chatId: -100, text: 'Hello, group!' });
    const sentMessageId = api.sent[0] && store.getScheduledPost(id)?.sentMessageId;
    expect(sentMessageId).toBeGreaterThan(0);
    expect(api.pinned).toEqual([{ chatId: -100, messageId: sentMessageId }]);
    expect(store.getScheduledPost(id)?.status).toBe('sent');

    // Re-running the worker sends nothing more (idempotent).
    const again = await runDueJobs(store, api, { now: new Date(sendAt.getTime() + 2000) });
    expect(again.processed).toBe(0);
    expect(api.sent).toHaveLength(1);
    expect(api.pinned).toHaveLength(1);
  });

  it('does not pin when pin is false', async () => {
    const sendAt = new Date(Date.now() + 60 * 1000);
    await createPost(-100, { sendAt: sendAt.toISOString(), pin: false });
    await runDueJobs(store, api, { now: new Date(sendAt.getTime() + 1000) });
    expect(api.sent).toHaveLength(1);
    expect(api.pinned).toHaveLength(0);
  });

  it('a cancelled post is never sent', async () => {
    const sendAt = new Date(Date.now() + 60 * 1000);
    const created = await createPost(-100, { sendAt: sendAt.toISOString() });
    const id = created.body.id as number;
    await req(`/api/group/-100/scheduled-posts/${id}`, { method: 'DELETE' });
    const stats = await runDueJobs(store, api, { now: new Date(sendAt.getTime() + 1000) });
    expect(stats.processed).toBe(1);
    expect(stats.errors).toEqual([]);
    expect(api.sent).toHaveLength(0);
    expect(store.getScheduledPost(id)?.status).toBe('cancelled');
  });

  it('a job for a missing post completes without error and sends nothing', async () => {
    store.addJob({
      kind: 'scheduled_post',
      targetId: 99999,
      groupId: -100,
      runAt: new Date().toISOString(),
    });
    const stats = await runDueJobs(store, api, { now: new Date() });
    expect(stats.processed).toBe(1);
    expect(stats.errors).toEqual([]);
    expect(api.sent).toHaveLength(0);
  });
});
