/**
 * Paid membership (tool 5): settings gating + validation, buy flow
 * (invoice payload, already_member), activation incl. duplicate-charge
 * idempotency, expiry job, revoke, and the bot's join-request gate +
 * successful_payment `memb:` branch.
 *
 * The buy route calls Telegram's createInvoiceLink over the network, so
 * the tests stub global fetch for api.telegram.org calls only and let
 * all other fetches (the test HTTP client) through to the real fetch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bot, type Transformer } from 'grammy';
import { createApp } from '../src/app.js';
import { createBot, miniAppDeepLink } from '../src/bot.js';
import type { Config } from '../src/config.js';
import { activateMembership, membershipPayload } from '../src/membership.js';
import type { Store } from '../src/store.js';
import { runDueJobs } from '../src/worker.js';
import { FakeTelegramApi, futureIso, makeGroup, tempStore, USER2 } from './helpers.js';

/** The update type `Bot.handleUpdate` accepts. */
type Update = Parameters<Bot['handleUpdate']>[0];

const FAKE_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';
const GROUP_ID = -100123;
const MEMBER_ID = 222;

const BOT_USER = {
  id: 999,
  is_bot: true,
  first_name: 'Admin Tools',
  username: 'groupadmintools_bot',
};

const MEMBER_USER = {
  id: MEMBER_ID,
  is_bot: false,
  first_name: 'Member',
  username: 'member',
};

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    port: 0,
    botToken: FAKE_TOKEN,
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

/** Stub only Telegram Bot API calls; let the test HTTP client through. */
let lastInvoiceBody: Record<string, unknown> | null = null;

function stubTelegramInvoice(): void {
  const realFetch = globalThis.fetch;
  lastInvoiceBody = null;
  vi.stubGlobal(
    'fetch',
    async (url: unknown, init?: unknown): Promise<Response> => {
      if (typeof url === 'string' && url.startsWith('https://api.telegram.org')) {
        lastInvoiceBody = JSON.parse(
          (init as { body?: string }).body ?? '{}',
        ) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ ok: true, result: 'https://t.me/invoice/test123' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return realFetch(url as string, init as RequestInit);
    },
  );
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

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(makeGroup({ id: GROUP_ID }));
  await start();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await stop();
  cleanup();
});

describe('PUT /api/group/:id/monetization-settings', () => {
  it('403 pro_required on a free group', async () => {
    const { status, body } = await req(`/api/group/${GROUP_ID}/monetization-settings`, {
      method: 'PUT',
      body: JSON.stringify({ paidMembershipEnabled: true }),
    });
    expect(status).toBe(403);
    expect(body.error).toBe('pro_required');
  });

  it('updates settings on a Pro group', async () => {
    proGroup();
    const { status, body } = await req(`/api/group/${GROUP_ID}/monetization-settings`, {
      method: 'PUT',
      body: JSON.stringify({
        paidMembershipEnabled: true,
        membershipPriceStars: 100,
        membershipDays: 60,
      }),
    });
    expect(status).toBe(200);
    expect(body.paidMembershipEnabled).toBe(true);
    expect(body.membershipPriceStars).toBe(100);
    expect(body.membershipDays).toBe(60);
  });

  const invalidCases: Array<{ name: string; patch: Record<string, unknown> }> = [
    { name: 'price 0', patch: { membershipPriceStars: 0 } },
    { name: 'price over max', patch: { membershipPriceStars: 10_001 } },
    { name: 'days 0', patch: { membershipDays: 0 } },
    { name: 'days over max', patch: { membershipDays: 366 } },
    {
      name: 'endsAt in the past',
      patch: { inviteContestEndsAt: new Date(Date.now() - 1000).toISOString() },
    },
    { name: 'endsAt over 90 days', patch: { inviteContestEndsAt: futureIso(60 * 24 * 91) } },
    { name: 'contest enabled with no end date', patch: { inviteContestEnabled: true } },
  ];
  for (const { name, patch } of invalidCases) {
    it(`400 invalid_input for ${name}`, async () => {
      proGroup();
      const { status, body } = await req(`/api/group/${GROUP_ID}/monetization-settings`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      expect(status).toBe(400);
      expect(body.error).toBe('invalid_input');
    });
  }

  it('enabling a contest schedules its end job', async () => {
    proGroup();
    const endsAt = futureIso(60);
    const { status } = await req(`/api/group/${GROUP_ID}/monetization-settings`, {
      method: 'PUT',
      body: JSON.stringify({ inviteContestEnabled: true, inviteContestEndsAt: endsAt }),
    });
    expect(status).toBe(200);
    // The job fires at endsAt: the contest is disabled afterwards and
    // the (empty) result message is posted to the group.
    await runDueJobs(store, api, { now: new Date(endsAt) });
    expect(store.getModSettings(GROUP_ID).inviteContestEnabled).toBe(false);
    expect(api.sent.some((m) => m.chatId === GROUP_ID)).toBe(true);
  });
});

describe('GET /api/group/:id/membership', () => {
  it('reports inactive with no membership', async () => {
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership`);
    expect(status).toBe(200);
    expect(body).toEqual({ active: false, expiresAt: null });
  });
});

describe('POST /api/group/:id/membership/buy', () => {
  it('403 when paid membership is not enabled', async () => {
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership/buy`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(403);
    expect(body.error).toBe('generic');
  });

  it('creates an issued payment with a memb: payload and returns the invoice link', async () => {
    proGroup();
    store.updateModSettings(GROUP_ID, {
      paidMembershipEnabled: true,
      membershipPriceStars: 50,
      membershipDays: 30,
    });
    stubTelegramInvoice();
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership/buy`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(200);
    expect(body.invoiceLink).toBe('https://t.me/invoice/test123');
    // The invoice was created with the memb: payload for dev user (id 1).
    const payload = lastInvoiceBody?.payload as string;
    expect(payload).toMatch(/^memb:-100123:1:[0-9a-f-]{36}$/);
    expect(lastInvoiceBody?.title).toBe('Admin Tools Membership — Test Group');
    // The issued payment row carries the same payload (pre-checkout
    // looks it up by payload) with empty period fields until confirmed.
    const issued = store.getPaymentByPayload(payload);
    expect(issued).not.toBeNull();
    expect(issued?.status).toBe('issued');
    expect(issued?.amountStars).toBe(50);
    expect(issued?.periodStartAt).toBe('');
    expect(issued?.periodEndAt).toBe('');
    expect(issued?.chargeId).toBe('');
  });

  it('409 already_member when the caller already has an active membership', async () => {
    proGroup();
    store.updateModSettings(GROUP_ID, {
      paidMembershipEnabled: true,
      membershipPriceStars: 50,
      membershipDays: 30,
    });
    // Dev user (id 1): issue + pay for a membership directly.
    const payload = membershipPayload(GROUP_ID, 1);
    store.addPayment({
      groupId: GROUP_ID,
      payerUserId: 1,
      amountStars: 50,
      chargeId: '',
      periodStartAt: '',
      periodEndAt: '',
      status: 'issued',
      payload,
    });
    await activateMembership(store, api, 'charge-1', payload);
    stubTelegramInvoice();
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership/buy`, {
      method: 'POST',
      body: '{}',
    });
    expect(status).toBe(409);
    expect(body.error).toBe('already_member');
  });
});

describe('activateMembership', () => {
  it('payload format is memb:<groupId>:<userId>:<uuid>', () => {
    expect(membershipPayload(GROUP_ID, MEMBER_ID)).toMatch(
      /^memb:-100123:222:[0-9a-f-]{36}$/,
    );
  });

  it('activates for membershipDays, confirms the payment, schedules expiry', async () => {
    store.updateModSettings(GROUP_ID, { membershipPriceStars: 50, membershipDays: 30 });
    const payload = membershipPayload(GROUP_ID, MEMBER_ID);
    store.addPayment({
      groupId: GROUP_ID,
      payerUserId: MEMBER_ID,
      amountStars: 50,
      chargeId: '',
      periodStartAt: '',
      periodEndAt: '',
      status: 'issued',
      payload,
    });
    const now = new Date();
    const result = await activateMembership(store, api, 'charge-9', payload, now);
    expect(result.activated).toBe(true);
    const row = store.getMembership(GROUP_ID, MEMBER_ID);
    expect(row?.status).toBe('active');
    expect(row?.chargeId).toBe('charge-9');
    expect(row?.expiresAt).toBe(
      new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    );
    const payment = store.getPaymentByChargeId('charge-9');
    expect(payment?.status).toBe('confirmed');
    expect(payment?.periodStartAt).toBe(now.toISOString());
    expect(payment?.periodEndAt).toBe(row?.expiresAt);
    // Receipt sent to the payer.
    expect(api.sent.some((m) => m.chatId === MEMBER_ID)).toBe(true);
    // One expiry job, due at expiresAt.
    const jobs = store.claimDueJobs(row!.expiresAt, 10);
    const expiryJobs = jobs.filter((j) => j.kind === 'membership_expiry');
    expect(expiryJobs).toHaveLength(1);
    expect(expiryJobs[0].targetId).toBe(MEMBER_ID);
  });

  it('duplicate charge id is a no-op (no double activation, no second job)', async () => {
    store.updateModSettings(GROUP_ID, { membershipPriceStars: 50, membershipDays: 30 });
    const payload = membershipPayload(GROUP_ID, MEMBER_ID);
    const first = await activateMembership(store, api, 'charge-dup', payload);
    expect(first.activated).toBe(true);
    const second = await activateMembership(store, api, 'charge-dup', payload);
    expect(second.activated).toBe(false);
    expect(second.paymentId).toBe(first.paymentId);
    expect(store.getMembership(GROUP_ID, MEMBER_ID)?.expiresAt).toBe(first.expiresAt);
    const jobs = store.claimDueJobs(first.expiresAt!, 10);
    expect(jobs.filter((j) => j.kind === 'membership_expiry')).toHaveLength(1);
  });

  it('expiry job marks the membership expired, notifies, and never removes the user', async () => {
    store.updateModSettings(GROUP_ID, { membershipPriceStars: 50, membershipDays: 30 });
    const payload = membershipPayload(GROUP_ID, MEMBER_ID);
    const result = await activateMembership(store, api, 'charge-exp', payload);
    expect(result.activated).toBe(true);
    // Run the worker at expiry: membership flips to expired, user is DM'd.
    await runDueJobs(store, api, { now: new Date(result.expiresAt!) });
    expect(store.getMembership(GROUP_ID, MEMBER_ID)?.status).toBe('expired');
    expect(api.sent.some((m) => m.chatId === MEMBER_ID)).toBe(true);
    expect(api.banned).toHaveLength(0);
    expect(api.unbanned).toHaveLength(0);
  });
});

describe('POST /api/group/:id/membership/revoke', () => {
  it('marks the membership expired without removing the user', async () => {
    const payload = membershipPayload(GROUP_ID, USER2.id);
    await activateMembership(store, api, 'charge-rev', payload);
    expect(store.getMembership(GROUP_ID, USER2.id)?.status).toBe('active');
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership/revoke`, {
      method: 'POST',
      body: JSON.stringify({ userId: USER2.id }),
    });
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(store.getMembership(GROUP_ID, USER2.id)?.status).toBe('expired');
    expect(api.banned).toHaveLength(0);
    expect(api.unbanned).toHaveLength(0);
  });

  it('404 when there is no membership to revoke', async () => {
    const { status, body } = await req(`/api/group/${GROUP_ID}/membership/revoke`, {
      method: 'POST',
      body: JSON.stringify({ userId: USER2.id }),
    });
    expect(status).toBe(404);
    expect(body.error).toBe('not_found');
  });
});

// ---------------------------------------------------------------------------
// Bot: join-request gate + successful_payment memb: branch
// ---------------------------------------------------------------------------

describe('bot join-request gate', () => {
  let bot: Bot;
  let calls: Array<{ method: string; payload: Record<string, unknown> }>;

  function installApiStub(): void {
    const transformer: Transformer = async (prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: {
            ...BOT_USER,
            can_join_groups: true,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
          },
        } as never;
      }
      if (method === 'sendMessage') {
        const p = payload as { chat_id: number; text: string };
        return {
          ok: true,
          result: {
            message_id: 1,
            date: 1,
            chat: { id: p.chat_id, type: 'private', first_name: 'Member' },
            text: p.text,
          },
        } as never;
      }
      if (method === 'approveChatJoinRequest') {
        return { ok: true, result: true } as never;
      }
      return prev(method, payload);
    };
    bot.api.config.use(transformer);
  }

  function joinRequestUpdate(): Update {
    return {
      update_id: 3,
      chat_join_request: {
        chat: { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
        from: MEMBER_USER,
        date: Math.floor(Date.now() / 1000),
      },
    } as Update;
  }

  beforeEach(async () => {
    calls = [];
    bot = createBot(FAKE_TOKEN, store);
    installApiStub();
    await bot.init();
  });

  it('approves the request when the user has an active membership', async () => {
    store.updateModSettings(GROUP_ID, { paidMembershipEnabled: true });
    const payload = membershipPayload(GROUP_ID, MEMBER_ID);
    await activateMembership(store, api, 'charge-join', payload);
    await bot.handleUpdate(joinRequestUpdate());
    expect(
      calls.some(
        (c) =>
          c.method === 'approveChatJoinRequest' &&
          (c.payload.chat_id === GROUP_ID || c.payload.chat_id === String(GROUP_ID)),
      ),
    ).toBe(true);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
  });

  it('DMs a membership deep link when the user has no active membership', async () => {
    store.updateModSettings(GROUP_ID, { paidMembershipEnabled: true });
    await bot.handleUpdate(joinRequestUpdate());
    expect(calls.some((c) => c.method === 'approveChatJoinRequest')).toBe(false);
    const dms = calls.filter((c) => c.method === 'sendMessage');
    expect(dms).toHaveLength(1);
    const markup = JSON.stringify(dms[0].payload.reply_markup);
    expect(markup).not.toContain('web_app');
    expect(markup).toContain(
      miniAppDeepLink('groupadmintools_bot', `membership_${GROUP_ID}`),
    );
  });

  it('does nothing when paid membership is disabled', async () => {
    await bot.handleUpdate(joinRequestUpdate());
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
    expect(calls.some((c) => c.method === 'approveChatJoinRequest')).toBe(false);
  });
});

describe('bot successful_payment memb: branch', () => {
  let bot: Bot;
  let calls: Array<{ method: string; payload: Record<string, unknown> }>;

  function installApiStub(): void {
    const transformer: Transformer = async (prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      if (method === 'getMe') {
        return {
          ok: true,
          result: {
            ...BOT_USER,
            can_join_groups: true,
            can_read_all_group_messages: false,
            supports_inline_queries: false,
          },
        } as never;
      }
      if (method === 'sendMessage') {
        const p = payload as { chat_id: number; text: string };
        return {
          ok: true,
          result: {
            message_id: 1,
            date: 1,
            chat: { id: p.chat_id, type: 'private', first_name: 'Member' },
            text: p.text,
          },
        } as never;
      }
      return prev(method, payload);
    };
    bot.api.config.use(transformer);
  }

  function paymentUpdate(payload: string, chargeId: string): Update {
    return {
      update_id: 4,
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        chat: { id: MEMBER_ID, type: 'private', first_name: 'Member' },
        from: MEMBER_USER,
        successful_payment: {
          currency: 'XTR',
          total_amount: 50,
          invoice_payload: payload,
          telegram_payment_charge_id: chargeId,
        },
      },
    } as Update;
  }

  beforeEach(async () => {
    calls = [];
    bot = createBot(FAKE_TOKEN, store);
    installApiStub();
    await bot.init();
  });

  it('activates the membership and sends a receipt', async () => {
    store.updateModSettings(GROUP_ID, { membershipPriceStars: 50, membershipDays: 30 });
    const payload = membershipPayload(GROUP_ID, MEMBER_ID);
    await bot.handleUpdate(paymentUpdate(payload, 'charge-bot-1'));
    const row = store.getMembership(GROUP_ID, MEMBER_ID);
    expect(row?.status).toBe('active');
    expect(row?.chargeId).toBe('charge-bot-1');
    const receipts = calls.filter(
      (c) => c.method === 'sendMessage' && c.payload.chat_id === MEMBER_ID,
    );
    expect(receipts).toHaveLength(1);
    // A redelivery of the same charge id does not extend or re-receipt.
    const expiresAt = row?.expiresAt;
    await bot.handleUpdate(paymentUpdate(payload, 'charge-bot-1'));
    expect(store.getMembership(GROUP_ID, MEMBER_ID)?.expiresAt).toBe(expiresAt);
    expect(
      calls.filter(
        (c) => c.method === 'sendMessage' && c.payload.chat_id === MEMBER_ID,
      ),
    ).toHaveLength(1);
  });
});
