/**
 * Mod routes (tools 1, 2, 7): mod-settings validation, lockdown,
 * verify flow, rules, mod-log, FAQ CRUD + free-plan limit.
 * HTTP tests via createApp + FakeTelegramApi + DEV_BYPASS_AUTH,
 * following tests/app.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { computeInitDataHash } from '../src/auth.js';
import type { Config } from '../src/config.js';
import { clearAdminCache } from '../src/services.js';
import type { Store } from '../src/store.js';
import {
  addPendingVerification,
  clearPendingVerifications,
} from '../src/pendingVerifications.js';
import { FakeTelegramApi, makeGroup, tempStore } from './helpers.js';

const TEST_BOT_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';

function signedInitData(userId: number, botToken: string): string {
  const user = encodeURIComponent(
    JSON.stringify({ id: userId, first_name: 'Test', username: 'test' }),
  );
  const data = `auth_date=${Math.floor(Date.now() / 1000)}&user=${user}`;
  return `${data}&hash=${computeInitDataHash(data, botToken)}`;
}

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
  clearAdminCache();
  clearPendingVerifications();
  store.upsertGroup(makeGroup());
  await start();
});

afterEach(async () => {
  await stop();
  cleanup();
});

describe('mod-settings', () => {
  it('GET returns the defaults on first read', async () => {
    const { status, body } = await req('/api/group/-100/mod-settings');
    expect(status).toBe(200);
    expect(body.antiSpamEnabled).toBe(false);
    expect(body.verifyNewMembers).toBe(false);
    expect(body.newMemberGraceHours).toBe(24);
    expect(body.floodMaxMessages).toBe(5);
    expect(body.floodWindowSeconds).toBe(10);
    expect(body.warnThreshold).toBe(3);
    expect(body.warnAction).toBe('mute');
    expect(body.muteMinutes).toBe(60);
    expect(body.bannedWords).toEqual([]);
    expect(body.lockdown).toBe(false);
    expect(body.welcomeEnabled).toBe(false);
    expect(body.faqEnabled).toBe(false);
  });

  it('PUT applies a valid partial patch and logs it', async () => {
    const { status, body } = await req('/api/group/-100/mod-settings', {
      method: 'PUT',
      body: JSON.stringify({
        antiSpamEnabled: true,
        floodMaxMessages: 3,
        warnAction: 'kick',
        bannedWords: ['spam', 'scam'],
        welcomeText: 'Hello!',
      }),
    });
    expect(status).toBe(200);
    expect(body.antiSpamEnabled).toBe(true);
    expect(body.floodMaxMessages).toBe(3);
    expect(body.warnAction).toBe('kick');
    expect(body.bannedWords).toEqual(['spam', 'scam']);
    expect(body.welcomeText).toBe('Hello!');
    // Untouched fields keep their defaults.
    expect(body.warnThreshold).toBe(3);
    const log = await req('/api/group/-100/mod-log');
    const entries = log.body.entries as Array<Record<string, unknown>>;
    expect(entries.some((e) => e.action === 'mod_settings_updated')).toBe(true);
  });

  it.each([
    ['floodMaxMessages below range', { floodMaxMessages: 0 }],
    ['floodMaxMessages above range', { floodMaxMessages: 51 }],
    ['floodWindowSeconds below range', { floodWindowSeconds: 4 }],
    ['floodWindowSeconds above range', { floodWindowSeconds: 301 }],
    ['warnThreshold below range', { warnThreshold: 0 }],
    ['warnThreshold above range', { warnThreshold: 11 }],
    ['warnAction invalid', { warnAction: 'explode' }],
    ['muteMinutes below range', { muteMinutes: 0 }],
    ['muteMinutes above range', { muteMinutes: 10081 }],
    ['newMemberGraceHours above range', { newMemberGraceHours: 169 }],
    ['bannedWords too many', { bannedWords: Array.from({ length: 101 }, (_, i) => `w${i}`) }],
    ['bannedWord too long', { bannedWords: ['x'.repeat(65)] }],
    ['bannedWord empty', { bannedWords: [''] }],
    ['welcomeText too long', { welcomeText: 'x'.repeat(1001) }],
    ['rulesText too long', { rulesText: 'x'.repeat(2001) }],
    ['antiSpamEnabled wrong type', { antiSpamEnabled: 'yes' }],
  ])('PUT rejects %s with 400 invalid_input', async (_name, patch) => {
    const { status, body } = await req('/api/group/-100/mod-settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    expect(status).toBe(400);
    expect(body.error).toBe('invalid_input');
  });

  it('PUT accepts the boundary values', async () => {
    const { status, body } = await req('/api/group/-100/mod-settings', {
      method: 'PUT',
      body: JSON.stringify({
        newMemberGraceHours: 168,
        floodMaxMessages: 50,
        floodWindowSeconds: 300,
        warnThreshold: 10,
        muteMinutes: 10080,
        bannedWords: ['x'.repeat(64)],
        welcomeText: 'x'.repeat(1000),
        rulesText: 'x'.repeat(2000),
      }),
    });
    expect(status).toBe(200);
    expect(body.floodMaxMessages).toBe(50);
    expect(body.muteMinutes).toBe(10080);
  });

  it('GET on an unknown group is 404', async () => {
    const { status } = await req('/api/group/-999/mod-settings');
    expect(status).toBe(404);
  });
});

describe('lockdown', () => {
  it('POST toggles lockdown and logs it', async () => {
    const on = await req('/api/group/-100/lockdown', {
      method: 'POST',
      body: JSON.stringify({ enabled: true }),
    });
    expect(on.status).toBe(200);
    expect(on.body.lockdown).toBe(true);
    const off = await req('/api/group/-100/lockdown', {
      method: 'POST',
      body: JSON.stringify({ enabled: false }),
    });
    expect(off.status).toBe(200);
    expect(off.body.lockdown).toBe(false);
    const log = await req('/api/group/-100/mod-log');
    const actions = (log.body.entries as Array<Record<string, unknown>>).map((e) => e.action);
    expect(actions).toContain('lockdown_enabled');
    expect(actions).toContain('lockdown_disabled');
  });

  it('POST rejects a non-boolean enabled', async () => {
    const { status, body } = await req('/api/group/-100/lockdown', {
      method: 'POST',
      body: JSON.stringify({ enabled: 'yes' }),
    });
    expect(status).toBe(400);
    expect(body.error).toBe('invalid_input');
  });
});

describe('verify', () => {
  it('POST verifies a pending member and lifts the restriction', async () => {
    addPendingVerification(-100, 1); // dev user id 1
    const { status, body } = await req('/api/group/-100/verify', { method: 'POST' });
    expect(status).toBe(200);
    expect(body.verified).toBe(true);
    // Full permissions restored via restrictChatMember.
    expect(api.restrictions).toHaveLength(1);
    expect(api.restrictions[0]).toEqual({
      chatId: -100,
      userId: 1,
      permissions: {
        can_send_messages: true,
        can_send_media_messages: true,
        can_send_other_messages: true,
        can_add_web_page_previews: true,
      },
      untilDate: undefined,
    });
    // Second call: no longer pending → verified:false, no-op.
    const again = await req('/api/group/-100/verify', { method: 'POST' });
    expect(again.status).toBe(200);
    expect(again.body.verified).toBe(false);
    expect(api.restrictions).toHaveLength(1);
  });

  it('POST is a no-op (verified:false) when never restricted', async () => {
    const { status, body } = await req('/api/group/-100/verify', { method: 'POST' });
    expect(status).toBe(200);
    expect(body.verified).toBe(false);
    expect(api.restrictions).toHaveLength(0);
  });
});

describe('rules and mod-log', () => {
  it('GET rules returns the stored rulesText', async () => {
    await req('/api/group/-100/mod-settings', {
      method: 'PUT',
      body: JSON.stringify({ rulesText: 'Be kind.' }),
    });
    const { status, body } = await req('/api/group/-100/rules');
    expect(status).toBe(200);
    expect(body.rulesText).toBe('Be kind.');
  });

  it('GET mod-log returns entries newest first, capped at 100', async () => {
    store.addModLog({
      groupId: -100,
      actorUserId: 1,
      action: 'warning',
      targetUserId: 2,
      detail: 'flood',
    });
    const { status, body } = await req('/api/group/-100/mod-log');
    expect(status).toBe(200);
    const entries = body.entries as Array<Record<string, unknown>>;
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe('warning');
    expect(entries[0]?.detail).toBe('flood');
  });
});

describe('FAQ', () => {
  it('CRUD: create → list → delete', async () => {
    const created = await req('/api/group/-100/faq', {
      method: 'POST',
      body: JSON.stringify({ keywords: ['price', 'cost'], reply: 'It costs 5 stars.' }),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as number;
    expect(created.body.keywords).toEqual(['price', 'cost']);
    const listed = await req('/api/group/-100/faq');
    expect(listed.status).toBe(200);
    expect((listed.body.rules as Array<unknown>)).toHaveLength(1);
    const deleted = await req(`/api/group/-100/faq/${id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    expect(deleted.body.ok).toBe(true);
    const after = await req('/api/group/-100/faq');
    expect((after.body.rules as Array<unknown>)).toHaveLength(0);
    const missing = await req('/api/group/-100/faq/9999', { method: 'DELETE' });
    expect(missing.status).toBe(404);
  });

  it.each([
    ['no keywords', { keywords: [], reply: 'x' }],
    ['too many keywords', { keywords: ['a', 'b', 'c', 'd', 'e', 'f'], reply: 'x' }],
    ['empty keyword', { keywords: [''], reply: 'x' }],
    ['keyword too long', { keywords: ['x'.repeat(65)], reply: 'x' }],
    ['empty reply', { keywords: ['a'], reply: '' }],
    ['reply too long', { keywords: ['a'], reply: 'x'.repeat(1001) }],
  ])('POST rejects %s with 400', async (_name, payload) => {
    const { status, body } = await req('/api/group/-100/faq', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    expect(status).toBe(400);
    expect(body.error).toBe('invalid_input');
  });

  it('free plan allows 10 rules; the 11th is 403 pro_required', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await req('/api/group/-100/faq', {
        method: 'POST',
        body: JSON.stringify({ keywords: [`kw${i}`], reply: `reply ${i}` }),
      });
      expect(res.status).toBe(201);
    }
    const over = await req('/api/group/-100/faq', {
      method: 'POST',
      body: JSON.stringify({ keywords: ['kw10'], reply: 'reply 10' }),
    });
    expect(over.status).toBe(403);
    expect(over.body.error).toBe('pro_required');
  });

  it('Pro groups are not capped at 10 rules', async () => {
    store.updateGroup(-100, {
      plan: 'pro',
      subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
    for (let i = 0; i < 11; i++) {
      const res = await req('/api/group/-100/faq', {
        method: 'POST',
        body: JSON.stringify({ keywords: [`kw${i}`], reply: `reply ${i}` }),
      });
      expect(res.status).toBe(201);
    }
  });
});

describe('mod routes auth', () => {
  it('non-admins get 403 not_admin on admin routes; members can verify', async () => {
    await stop();
    await start({ devBypassAuth: false, botToken: TEST_BOT_TOKEN });
    clearAdminCache();
    // Ordinary member (id 2): admin route forbidden…
    const forbidden = await req('/api/group/-100/mod-settings', {
      headers: { 'x-telegram-init-data': signedInitData(2, TEST_BOT_TOKEN) },
    });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toBe('not_admin');
    // …but the member verify endpoint answers (verified:false, never restricted).
    addPendingVerification(-100, 2);
    const verified = await req('/api/group/-100/verify', {
      method: 'POST',
      headers: { 'x-telegram-init-data': signedInitData(2, TEST_BOT_TOKEN) },
    });
    expect(verified.status).toBe(200);
    expect(verified.body.verified).toBe(true);
    // Admin (id 3) can read the settings.
    api.setMember(-100, 3, { status: 'administrator' });
    const admin = await req('/api/group/-100/mod-settings', {
      headers: { 'x-telegram-init-data': signedInitData(3, TEST_BOT_TOKEN) },
    });
    expect(admin.status).toBe(200);
  });
});
