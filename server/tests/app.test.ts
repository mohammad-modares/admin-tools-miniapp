import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { Config } from '../src/config.js';
import type { Store } from '../src/store.js';
import { FakeTelegramApi, futureIso, makeGroup, tempStore } from './helpers.js';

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

async function start(configOverrides: Partial<Config> = {}) {
  const app = createApp(testConfig(configOverrides), store, { telegramApi: api });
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

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(makeGroup());
  await start();
});

afterEach(async () => {
  await stop();
  cleanup();
});

describe('HTTP API', () => {
  it('health answers ok', async () => {
    const { status, body } = await req('/health');
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('dashboard requires a groupId and returns the group + tools', async () => {
    expect((await req('/api/dashboard')).status).toBe(400);
    const { status, body } = await req('/api/dashboard?groupId=-100');
    expect(status).toBe(200);
    expect((body.group as Record<string, unknown>).plan).toBe('free');
    expect((body.group as Record<string, unknown>).isAdmin).toBe(true);
    expect(body.tools).toEqual([]);
    const missing = await req('/api/dashboard?groupId=-999');
    expect(missing.status).toBe(404);
  });

  it('giveaway lifecycle: create → enter → run-early → public result', async () => {
    const created = await req('/api/group/-100/giveaways', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Prize',
        winnerCount: 1,
        reserveCount: 1,
        deadlineAt: futureIso(60),
      }),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    const token = created.body.publicToken as string;
    expect(created.body.seedCommitment).toMatch(/^[0-9a-f]{64}$/);

    // The seed is hidden from the detail endpoint before the draw.
    const detail = await req(`/api/giveaways/${id}`);
    expect(detail.status).toBe(200);
    expect((detail.body.giveaway as Record<string, unknown>).seed).toBe('');

    // Enter twice: second enter is a 409 already_entered.
    // Mutations return the updated detail DTO (contract), not { ok: true }.
    const entered = await req(`/api/giveaways/${id}/enter`, { method: 'POST' });
    expect(entered.status).toBe(200);
    expect((entered.body.giveaway as Record<string, unknown>).id).toBe(id);
    expect(entered.body.myEntry).toBeDefined();
    const again = await req(`/api/giveaways/${id}/enter`, { method: 'POST' });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('already_entered');

    // Public page before the draw: no winners, no revealed seed.
    const before = await req(`/r/${token}`);
    expect(before.status).toBe(200);
    expect(before.body.winners).toEqual([]);
    expect(before.body.revealedSeed).toBeNull();

    // Run the draw early.
    const ran = await req(`/api/giveaways/${id}/run-early`, { method: 'POST' });
    expect(ran.status).toBe(200);
    expect((ran.body.giveaway as Record<string, unknown>).status).toBe('drawn');

    const after = await req(`/r/${token}`);
    expect(after.status).toBe(200);
    expect((after.body.winners as Array<unknown>)).toHaveLength(1);
    expect(after.body.revealedSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(after.body.commitmentHash).toBe(created.body.seedCommitment);
    expect(after.body.listHash).toMatch(/^[0-9a-f]{64}$/);
    expect(after.body.branding).toBe(true);

    const unknown = await req('/r/does-not-exist');
    expect(unknown.status).toBe(404);
  });

  it('poll create → vote → detail shows counts to the admin', async () => {
    const created = await req('/api/group/-100/polls', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'quiz',
        question: '2+2?',
        options: ['4', '5'],
        correctOption: 0,
        deadlineAt: futureIso(60),
      }),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    const voted = await req(`/api/polls/${id}/vote`, {
      method: 'POST',
      body: JSON.stringify({ choices: [0], answerMs: 1200 }),
    });
    expect(voted.status).toBe(200);
    // Vote returns the updated poll detail (contract), not { ok: true }.
    expect((voted.body.poll as Record<string, unknown>).id).toBe(id);
    expect(voted.body.myVote).toBeDefined();
    const detail = await req(`/api/polls/${id}`);
    expect(detail.status).toBe(200);
    // The correct answer is never revealed before close.
    expect((detail.body.poll as Record<string, unknown>).correctOption).toBeNull();
    expect(detail.body.counts).toEqual([1, 0]);
    expect(detail.body.totalVotes).toBe(1);
  });

  it('event create → rsvp → waitlist when full', async () => {
    const created = await req('/api/group/-100/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Call',
        startsAt: futureIso(60 * 25),
        capacity: 1,
      }),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    const rsvp = await req(`/api/events/${id}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ status: 'coming' }),
    });
    expect(rsvp.status).toBe(200);
    const myRsvp = rsvp.body.myRsvp as { status?: unknown } | undefined;
    expect(myRsvp?.status).toBe('coming');
    expect(rsvp.body.waitlisted).toBe(false);
    const detail = await req(`/api/events/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.counts).toEqual({ coming: 1, maybe: 0, notComing: 0, waitlist: 0 });
  });

  it('trial starts once; subscribe without a bot token is unavailable', async () => {
    const first = await req('/api/group/-100/trial', { method: 'POST' });
    expect(first.status).toBe(200);
    expect(first.body.onTrial).toBe(true);
    const second = await req('/api/group/-100/trial', { method: 'POST' });
    expect(second.status).toBe(409);
    const sub = await req('/api/group/-100/subscribe', { method: 'POST' });
    expect(sub.status).toBe(503);
    expect(sub.body.error).toBe('payment_failed');
  });

  it('me language + data endpoints work', async () => {
    const bad = await req('/api/me/language', {
      method: 'POST',
      body: JSON.stringify({ language: 'xx' }),
    });
    expect(bad.status).toBe(400);
    const ok = await req('/api/me/language', {
      method: 'POST',
      body: JSON.stringify({ language: 'fa' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.language).toBe('fa');
    const data = await req('/api/me/data');
    expect(data.status).toBe(200);
    const counts = data.body.counts as { giveawayEntries?: unknown } | undefined;
    expect(counts?.giveawayEntries).toBe(0);
  });

  it('cron endpoint enforces its secret', async () => {
    const noSecret = await req('/api/cron/run', { method: 'POST' });
    expect(noSecret.status).toBe(403);
    const withSecret = await req('/api/cron/run', {
      method: 'POST',
      headers: { 'x-cron-secret': 'test-secret' },
    });
    expect(withSecret.status).toBe(200);
    expect(withSecret.body.ok).toBe(true);
  });

  it('cron endpoint is disabled (404) when no secret is configured', async () => {
    await stop();
    await start({ cronSecret: '' });
    const res = await req('/api/cron/run', {
      method: 'POST',
      headers: { 'x-cron-secret': 'anything' },
    });
    expect(res.status).toBe(404);
  });
});
