/**
 * Bot tests: /start carries the group id in a group (blank screen
 * otherwise), promotion member -> admin re-sends the welcome, and
 * adding directly as admin sends it exactly once. No network — the Bot
 * API is stubbed with a grammY transformer and a temp store.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bot, type Transformer } from 'grammy';
import { createBot } from '../src/bot.js';
import type { Store } from '../src/store.js';
import { makeGroup, tempStore } from './helpers.js';

/** The update type `Bot.handleUpdate` accepts (grammy keeps `Update` in @grammyjs/types). */
type Update = Parameters<Bot['handleUpdate']>[0];

const WEBAPP_URL = 'https://example.invalid';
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

/** The dashboard web_app URL of the n-th sendMessage call, if any. */
function sentWebAppUrl(nth: number): string | undefined {
  const sent = calls.filter((c) => c.method === 'sendMessage');
  const call = sent[nth];
  if (!call) return undefined;
  const markup = call.payload.reply_markup as
    | { inline_keyboard?: Array<Array<{ web_app?: { url?: string } }>> }
    | undefined;
  return markup?.inline_keyboard?.[0]?.[0]?.web_app?.url;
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
  bot = createBot(FAKE_TOKEN, store, WEBAPP_URL);
  installApiStub();
  await bot.init();
});

afterEach(() => {
  cleanup();
});

describe('bot entry points', () => {
  it('/start in a group links the dashboard to that group', async () => {
    await bot.handleUpdate(startUpdate('supergroup'));
    expect(sentWebAppUrl(0)).toBe(`${WEBAPP_URL}?groupId=${GROUP_ID}`);
  });

  it('/start in a private chat links the plain app URL (no group)', async () => {
    await bot.handleUpdate(startUpdate('private'));
    expect(sentWebAppUrl(0)).toBe(WEBAPP_URL);
  });

  it('adding the bot directly as admin sends one welcome', async () => {
    await bot.handleUpdate(memberUpdate('left', 'administrator'));
    expect(sentWebAppUrl(0)).toBe(`${WEBAPP_URL}?groupId=${GROUP_ID}`);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    const group = store.getGroup(GROUP_ID);
    expect(group?.title).toBe('Test Group');
    expect(group?.status).toBe('active');
  });

  it('promoting member -> admin re-sends the welcome', async () => {
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
    await bot.handleUpdate(memberUpdate('member', 'administrator'));
    expect(sentWebAppUrl(0)).toBe(`${WEBAPP_URL}?groupId=${GROUP_ID}`);
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(1);
    expect(store.getGroup(GROUP_ID)?.status).toBe('active');
  });

  it('bot removed marks the group bot_removed and sends no welcome', async () => {
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
    await bot.handleUpdate(memberUpdate('administrator', 'left'));
    expect(calls.filter((c) => c.method === 'sendMessage')).toHaveLength(0);
    expect(store.getGroup(GROUP_ID)?.status).toBe('bot_removed');
  });
});
