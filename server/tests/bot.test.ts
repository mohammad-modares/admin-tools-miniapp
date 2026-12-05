/**
 * Bot tests: /start carries the group id in a group (blank screen
 * otherwise), promotion member -> admin re-sends the welcome, and
 * adding directly as admin sends it exactly once. No network — the Bot
 * API is stubbed with a grammY transformer and a temp store.
 *
 * Group messages must never contain a `web_app` button: Telegram
 * rejects those in groups with BUTTON_TYPE_INVALID. Links are plain
 * `url` buttons to the t.me Mini App deep link (?startapp=...).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bot, type Transformer } from 'grammy';
import { createBot, miniAppDeepLink, renderToolMessage } from '../src/bot.js';
import type { Store } from '../src/store.js';
import {
  createEvent,
  createGiveaway,
  createPoll,
  parseGiveawayInput,
} from '../src/services.js';
import { ADMIN, FakeTelegramApi, futureIso, makeGroup, tempStore } from './helpers.js';

/** The update type `Bot.handleUpdate` accepts (grammy keeps `Update` in @grammyjs/types). */
type Update = Parameters<Bot['handleUpdate']>[0];

const FAKE_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';
const GROUP_ID = -100123;

const BOT_USER = {
  id: 999,
  is_bot: true,
  first_name: 'Admin Tools',
  username: 'groupadmintools_bot',
};

const ADMIN_USER = {
  id: 111,
  is_bot: false,
  first_name: 'Admin',
  username: 'admin',
};

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

let store: Store;
let cleanup: () => void;
let bot: Bot;
let calls: ApiCall[];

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
          chat: { id: p.chat_id, type: 'supergroup', title: 'Test Group' },
          text: p.text,
        },
      } as never;
    }
    return prev(method, payload);
  };
  bot.api.config.use(transformer);
}

/** The dashboard `url` button of the n-th sendMessage call, if any. */
function sentLinkUrl(nth: number): string | undefined {
  const sent = calls.filter((c) => c.method === 'sendMessage');
  const call = sent[nth];
  if (!call) return undefined;
  const markup = call.payload.reply_markup as
    | { inline_keyboard?: Array<Array<{ url?: string }>> }
    | undefined;
  return markup?.inline_keyboard?.[0]?.[0]?.url;
}

/** Every reply_markup the bot sent in this test (serialized). */
function allSentMarkups(): string {
  return JSON.stringify(
    calls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => c.payload.reply_markup),
  );
}

function startUpdate(chatType: 'private' | 'supergroup'): Update {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat:
        chatType === 'private'
          ? { id: 111, type: 'private', first_name: 'Admin' }
          : { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
      from: ADMIN_USER,
      text: '/start',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  } as Update;
}

function memberUpdate(oldStatus: string, newStatus: string): Update {
  return {
    update_id: 2,
    my_chat_member: {
      chat: { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
      from: ADMIN_USER,
      date: Math.floor(Date.now() / 1000),
      old_chat_member: { status: oldStatus, user: BOT_USER },
      new_chat_member: { status: newStatus, user: BOT_USER },
    },
  } as Update;
}

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  calls = [];
  bot = createBot(FAKE_TOKEN, store);
  installApiStub();
  await bot.init();
});

afterEach(() => {
  cleanup();
});

describe('bot entry points', () => {
  it('/start in a group links the dashboard to that group', async () => {
    await bot.handleUpdate(startUpdate('supergroup'));
    expect(sentLinkUrl(0)).toBe(
      miniAppDeepLink('groupadmintools_bot', `group_${GROUP_ID}`),
    );
  });

  it('/start in a private chat links the plain app URL (no group)', async () => {
    await bot.handleUpdate(startUpdate('private'));
    expect(sentLinkUrl(0)).toBe('https://t.me/groupadmintools_bot/admintools');
  });

  it('/start sends no web_app button anywhere', async () => {
    await bot.handleUpdate(startUpdate('supergroup'));
    await bot.handleUpdate(startUpdate('private'));
    expect(allSentMarkups()).not.toContain('web_app');
  });

  it('adding the bot directly as admin sends one welcome', async () => {
    await bot.handleUpdate(memberUpdate('left', 'administrator'));
    expect(sentLinkUrl(0)).toBe(
      miniAppDeepLink('groupadmintools_bot', `group_${GROUP_ID}`),
    );
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    const group = store.getGroup(GROUP_ID);
    expect(group?.title).toBe('Test Group');
    expect(group?.status).toBe('active');
  });

  it('promoting member -> admin re-sends the welcome', async () => {
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
    await bot.handleUpdate(memberUpdate('member', 'administrator'));
    expect(sentLinkUrl(0)).toBe(
      miniAppDeepLink('groupadmintools_bot', `group_${GROUP_ID}`),
    );
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    expect(store.getGroup(GROUP_ID)?.status).toBe('active');
  });

  it('welcome message sends no web_app button', async () => {
    await bot.handleUpdate(memberUpdate('left', 'administrator'));
    expect(allSentMarkups()).not.toContain('web_app');
  });

  it('bot removed marks the group bot_removed and sends no welcome', async () => {
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
    await bot.handleUpdate(memberUpdate('administrator', 'left'));
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
    expect(store.getGroup(GROUP_ID)?.status).toBe('bot_removed');
  });
});

describe('group tool message keyboards', () => {
  let api: FakeTelegramApi;

  beforeEach(() => {
    api = new FakeTelegramApi();
    api.botUsername = 'testbot';
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
  });

  function seedTools() {
    const group = store.getGroup(GROUP_ID)!;
    const giveaway = createGiveaway(
      store,
      group,
      ADMIN.id,
      parseGiveawayInput(
        { title: 'Prize', winnerCount: 1, reserveCount: 0, deadlineAt: futureIso(60) },
        new Date(),
      ),
    );
    const poll = createPoll(store, group, ADMIN.id, {
      kind: 'single',
      question: 'Food?',
      options: ['1', '2'],
      maxChoices: 1,
      correctOption: null,
      explanation: '',
      anonymous: false,
      deadlineAt: new Date(futureIso(60)),
    });
    const event = createEvent(store, group, ADMIN.id, {
      title: 'Call',
      description: '',
      startsAt: new Date(futureIso(60 * 25)),
      location: '',
      link: '',
      capacity: 0,
    });
    return { giveaway, poll, event };
  }

  it.each([
    ['giveaway', 'giveaway'],
    ['poll', 'poll'],
    ['event', 'event'],
  ] as const)(
    '%s message links with a url deep link and no web_app button',
    async (kind, expectedKind) => {
      const { giveaway, poll, event } = seedTools();
      const id = kind === 'giveaway' ? giveaway.id : kind === 'poll' ? poll.id : event.id;
      const rendered = await renderToolMessage(store, api, kind, id, 'en');
      expect(rendered).not.toBeNull();
      const markup = JSON.stringify(rendered!.replyMarkup);
      expect(markup).not.toContain('web_app');
      const rows = rendered!.replyMarkup.inline_keyboard;
      const linkRow = rows.find((r) => r.some((b) => b.url !== undefined));
      expect(linkRow).toBeDefined();
      expect(linkRow![0].url).toBe(
        `https://t.me/testbot/admintools?startapp=${expectedKind}_${id}`,
      );
    },
  );

  it('callback buttons (vote / enter / RSVP) are kept alongside the link', async () => {
    const { giveaway, poll, event } = seedTools();
    const g = await renderToolMessage(store, api, 'giveaway', giveaway.id, 'en');
    expect(JSON.stringify(g!.replyMarkup)).toContain('g:enter:');
    const p = await renderToolMessage(store, api, 'poll', poll.id, 'en');
    expect(JSON.stringify(p!.replyMarkup)).toContain('p:vote:');
    const e = await renderToolMessage(store, api, 'event', event.id, 'en');
    expect(JSON.stringify(e!.replyMarkup)).toContain('e:rsvp:');
  });

  it('omits the link row entirely when the bot username is unknown', async () => {
    api.botUsername = null;
    const { poll } = seedTools();
    const rendered = await renderToolMessage(store, api, 'poll', poll.id, 'en');
    expect(rendered).not.toBeNull();
    const markup = JSON.stringify(rendered!.replyMarkup);
    expect(markup).not.toContain('web_app');
    expect(markup).not.toContain('t.me/');
    // The vote buttons still work without the link row.
    expect(markup).toContain('p:vote:');
  });
});
