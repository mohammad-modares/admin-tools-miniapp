/**
 * Bot handler tests for tools 1, 2, 7: chat_member join (verify +
 * welcome), group-text moderation (lockdown / flood / new-member link
 * / banned word), FAQ auto-replies, message counting, /rules.
 *
 * No network — the Bot API is stubbed with a grammY transformer and a
 * temp store, following tests/bot.test.ts. Group messages must never
 * contain a `web_app` button: links are plain `url` buttons to the
 * t.me Mini App deep link (?startapp=verify_<groupId>).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bot, type Transformer } from 'grammy';
import { clearModBotState, createBot, miniAppDeepLink } from '../src/bot.js';
import { hasPendingVerification } from '../src/pendingVerifications.js';
import { clearAdminCache } from '../src/services.js';
import type { Store } from '../src/store.js';
import { makeGroup, tempStore } from './helpers.js';

/** The update type `Bot.handleUpdate` accepts. */
type Update = Parameters<Bot['handleUpdate']>[0];

const FAKE_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';
const GROUP_ID = -100123;

const BOT_USER = {
  id: 999,
  is_bot: true,
  first_name: 'Admin Tools',
  username: 'groupadmintools_bot',
};

const JOINER = {
  id: 222,
  is_bot: false,
  first_name: 'Newbie',
  username: 'newbie',
};

const MEMBER_USER = {
  id: 222,
  is_bot: false,
  first_name: 'Newbie',
  username: 'newbie',
};

interface ApiCall {
  method: string;
  payload: Record<string, unknown>;
}

let store: Store;
let cleanup: () => void;
let bot: Bot;
let calls: ApiCall[];
/** Status the getChatMember stub returns (default: ordinary member). */
let memberStatus = 'member';
let nextMessageId = 1;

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
    if (method === 'getChatMember') {
      return {
        ok: true,
        result: {
          user: MEMBER_USER,
          status: memberStatus,
        },
      } as never;
    }
    if (method === 'sendMessage') {
      const p = payload as { chat_id: number; text: string };
      return {
        ok: true,
        result: {
          message_id: nextMessageId++,
          date: 1,
          chat: { id: p.chat_id, type: 'supergroup', title: 'Test Group' },
          text: p.text,
        },
      } as never;
    }
    if (
      method === 'deleteMessage' ||
      method === 'restrictChatMember' ||
      method === 'banChatMember' ||
      method === 'unbanChatMember'
    ) {
      return { ok: true, result: true } as never;
    }
    return prev(method, payload);
  };
  bot.api.config.use(transformer);
}

function sentTexts(): string[] {
  return calls
    .filter((c) => c.method === 'sendMessage')
    .map((c) => c.payload.text as string);
}

function sentMarkups(): string {
  return JSON.stringify(
    calls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => c.payload.reply_markup),
  );
}

function callsOf(method: string): ApiCall[] {
  return calls.filter((c) => c.method === method);
}

function groupMessage(
  text: string,
  overrides: Record<string, unknown> = {},
): Update {
  return {
    update_id: 1,
    message: {
      message_id: nextMessageId++,
      date: Math.floor(Date.now() / 1000),
      chat: { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
      from: MEMBER_USER,
      text,
      ...overrides,
    },
  } as Update;
}

function joinUpdate(oldStatus = 'left', newStatus = 'member', user = JOINER): Update {
  return {
    update_id: 2,
    chat_member: {
      chat: { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
      from: { id: 111, is_bot: false, first_name: 'Admin', username: 'admin' },
      date: Math.floor(Date.now() / 1000),
      old_chat_member: { status: oldStatus, user },
      new_chat_member: { status: newStatus, user },
    },
  } as Update;
}

function rulesCommand(chatType: 'private' | 'supergroup'): Update {
  return {
    update_id: 3,
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat:
        chatType === 'private'
          ? { id: 222, type: 'private', first_name: 'Newbie' }
          : { id: GROUP_ID, type: 'supergroup', title: 'Test Group' },
      from: MEMBER_USER,
      text: '/rules',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  } as Update;
}

beforeEach(async () => {
  ({ store, cleanup } = tempStore());
  calls = [];
  memberStatus = 'member';
  nextMessageId = 1;
  clearAdminCache();
  clearModBotState();
  store.upsertGroup(makeGroup({ id: GROUP_ID }));
  bot = createBot(FAKE_TOKEN, store);
  installApiStub();
  await bot.init();
  calls = []; // drop the getMe call from init
});

afterEach(() => {
  cleanup();
});

describe('chat_member join: verify + welcome', () => {
  it('verify on: restricts the joiner, records pending, sends a url-button verify message', async () => {
    store.updateModSettings(GROUP_ID, { verifyNewMembers: true });
    await bot.handleUpdate(joinUpdate());
    const restricts = callsOf('restrictChatMember');
    expect(restricts).toHaveLength(1);
    expect(restricts[0]?.payload).toMatchObject({
      chat_id: GROUP_ID,
      user_id: JOINER.id,
      permissions: {
        can_send_messages: false,
        can_send_media_messages: false,
        can_send_other_messages: false,
        can_add_web_page_previews: false,
      },
    });
    expect(hasPendingVerification(GROUP_ID, JOINER.id)).toBe(true);
    const texts = sentTexts();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('verify');
    expect(sentMarkups()).not.toContain('web_app');
    const markup = JSON.parse(sentMarkups()) as Array<{
      inline_keyboard?: Array<Array<{ url?: string }>>;
    }>;
    expect(markup[0]?.inline_keyboard?.[0]?.[0]?.url).toBe(
      miniAppDeepLink('groupadmintools_bot', `verify_${GROUP_ID}`),
    );
    expect(store.listModLog(GROUP_ID, 10).some((e) => e.action === 'member_restricted_verify')).toBe(true);
  });

  it('welcome on, verify off: sends welcome + rules, no restriction, no button', async () => {
    store.updateModSettings(GROUP_ID, {
      welcomeEnabled: true,
      welcomeText: 'Welcome!',
      rulesText: 'Be kind.',
    });
    await bot.handleUpdate(joinUpdate());
    expect(callsOf('restrictChatMember')).toHaveLength(0);
    expect(hasPendingVerification(GROUP_ID, JOINER.id)).toBe(false);
    expect(sentTexts()).toEqual(['Welcome!\n\nBe kind.']);
    expect(sentMarkups()).toBe('[null]');
  });

  it('verify + welcome on: sends both messages, welcome carries the verify link', async () => {
    store.updateModSettings(GROUP_ID, {
      verifyNewMembers: true,
      welcomeEnabled: true,
      welcomeText: 'Welcome!',
      rulesText: 'Be kind.',
    });
    await bot.handleUpdate(joinUpdate());
    expect(sentTexts()).toHaveLength(2);
    expect(sentTexts()[1]).toBe('Welcome!\n\nBe kind.');
    expect(sentMarkups()).not.toContain('web_app');
    expect(sentMarkups()).toContain(`verify_${GROUP_ID}`);
  });

  it('does nothing when both verify and welcome are off', async () => {
    await bot.handleUpdate(joinUpdate());
    expect(calls).toHaveLength(0);
    expect(hasPendingVerification(GROUP_ID, JOINER.id)).toBe(false);
  });

  it('ignores bot joiners and non-join status changes', async () => {
    store.updateModSettings(GROUP_ID, { verifyNewMembers: true });
    await bot.handleUpdate(
      joinUpdate('left', 'member', { ...JOINER, is_bot: true }),
    );
    // Restriction change (member -> member) is not a join.
    await bot.handleUpdate(joinUpdate('member', 'member'));
    // An admin joining is not restricted.
    await bot.handleUpdate(joinUpdate('left', 'administrator'));
    expect(callsOf('restrictChatMember')).toHaveLength(0);
    expect(sentTexts()).toHaveLength(0);
  });
});

describe('/rules command', () => {
  it('in a group replies with the rules text, or noRules when empty', async () => {
    await bot.handleUpdate(rulesCommand('supergroup'));
    expect(sentTexts()[0]).toContain('No rules');
    store.updateModSettings(GROUP_ID, { rulesText: 'Be kind.' });
    await bot.handleUpdate(rulesCommand('supergroup'));
    expect(sentTexts()[1]).toBe('Be kind.');
  });

  it('in a private chat replies rulesPrivate', async () => {
    await bot.handleUpdate(rulesCommand('private'));
    expect(sentTexts()[0]).toContain('per group');
  });
});

describe('group text moderation', () => {
  it('flood: the 6th message in 10 s is deleted and warned', async () => {
    store.updateModSettings(GROUP_ID, { antiSpamEnabled: true });
    for (let i = 0; i < 5; i++) {
      await bot.handleUpdate(groupMessage('hello'));
    }
    expect(callsOf('deleteMessage')).toHaveLength(0);
    await bot.handleUpdate(groupMessage('hello'));
    expect(callsOf('deleteMessage')).toHaveLength(1);
    expect(callsOf('deleteMessage')[0]?.payload.chat_id).toBe(GROUP_ID);
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(1);
    expect(store.listModLog(GROUP_ID, 10).some((e) => e.detail === 'flood')).toBe(true);
  });

  it('escalates to a mute at the warn threshold', async () => {
    store.updateModSettings(GROUP_ID, {
      antiSpamEnabled: true,
      warnThreshold: 2,
      warnAction: 'mute',
      muteMinutes: 30,
    });
    // Two floods (with a fresh window each time — the window is
    // per-user, so use a banned word for the second offence instead
    // of waiting out the flood window).
    for (let i = 0; i < 6; i++) {
      await bot.handleUpdate(groupMessage('hello'));
    }
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(1);
    store.updateModSettings(GROUP_ID, { bannedWords: ['spam'] });
    clearModBotState();
    await bot.handleUpdate(groupMessage('this is spam'));
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(2);
    const restricts = callsOf('restrictChatMember');
    expect(restricts).toHaveLength(1);
    const payload = restricts[0]?.payload as Record<string, unknown>;
    const permissions = payload.permissions as Record<string, unknown>;
    expect(permissions.can_send_messages).toBe(false);
    expect(typeof payload.until_date).toBe('number');
    expect(store.listModLog(GROUP_ID, 10).some((e) => e.action === 'warn_action_mute')).toBe(true);
    // The escalation notice goes to the group.
    expect(sentTexts().some((t) => t.includes('mute'))).toBe(true);
  });

  it('banned word: message deleted and warned', async () => {
    store.updateModSettings(GROUP_ID, {
      antiSpamEnabled: true,
      bannedWords: ['SpAm'],
    });
    await bot.handleUpdate(groupMessage('this is SPAMMY text'));
    expect(callsOf('deleteMessage')).toHaveLength(1);
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(1);
  });

  it('new-member link: a joiner posting a URL inside the grace period is deleted', async () => {
    store.updateModSettings(GROUP_ID, { antiSpamEnabled: true });
    await bot.handleUpdate(joinUpdate());
    await bot.handleUpdate(
      groupMessage('check this out https://example.com', {
        entities: [{ type: 'url', offset: 15, length: 19 }],
      }),
    );
    expect(callsOf('deleteMessage')).toHaveLength(1);
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(1);
    expect(store.listModLog(GROUP_ID, 10).some((e) => e.detail === 'new_member_link')).toBe(true);
  });

  it('new-member link: forwards are deleted too; plain text is not', async () => {
    store.updateModSettings(GROUP_ID, { antiSpamEnabled: true });
    await bot.handleUpdate(joinUpdate());
    await bot.handleUpdate(
      groupMessage('forwarded post', {
        forward_origin: { type: 'user', sender_user: JOINER, date: 1 },
      }),
    );
    expect(callsOf('deleteMessage')).toHaveLength(1);
    clearModBotState();
    await bot.handleUpdate(groupMessage('just chatting, no links'));
    expect(callsOf('deleteMessage')).toHaveLength(1);
  });

  it('lockdown: non-admin messages are deleted and logged, without a warning', async () => {
    store.updateModSettings(GROUP_ID, { antiSpamEnabled: true, lockdown: true });
    await bot.handleUpdate(groupMessage('hello'));
    expect(callsOf('deleteMessage')).toHaveLength(1);
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(0);
    expect(
      store.listModLog(GROUP_ID, 10).some((e) => e.action === 'message_deleted_lockdown'),
    ).toBe(true);
  });

  it('admin messages are never moderated', async () => {
    memberStatus = 'administrator';
    store.updateModSettings(GROUP_ID, {
      antiSpamEnabled: true,
      lockdown: true,
      bannedWords: ['spam'],
    });
    await bot.handleUpdate(groupMessage('spam spam spam'));
    expect(callsOf('deleteMessage')).toHaveLength(0);
    expect(store.countWarnings(GROUP_ID, MEMBER_USER.id)).toBe(0);
  });

  it('does nothing when anti-spam and analytics are both off', async () => {
    store.updateModSettings(GROUP_ID, { bannedWords: ['spam'] });
    await bot.handleUpdate(groupMessage('spam'));
    expect(callsOf('deleteMessage')).toHaveLength(0);
    expect(store.getMessagesPerDay(GROUP_ID, 1).reduce((a, d) => a + d.count, 0)).toBe(0);
  });
});

describe('FAQ auto-replies and counting', () => {
  it('replies once per group per 30 s, then counts the messages', async () => {
    store.updateModSettings(GROUP_ID, { faqEnabled: true, antiSpamEnabled: true });
    store.createFaqRule({
      groupId: GROUP_ID,
      keywords: ['price'],
      reply: 'It costs 5 stars.',
      createdBy: 111,
    });
    await bot.handleUpdate(groupMessage('what is the price?'));
    await bot.handleUpdate(groupMessage('and the price again?'));
    const replies = sentTexts().filter((t) => t === 'It costs 5 stars.');
    expect(replies).toHaveLength(1);
    // Both messages were still counted for analytics.
    expect(store.getMessagesPerDay(GROUP_ID, 1).reduce((a, d) => a + d.count, 0)).toBe(2);
  });

  it('counts messages when analytics is on (Pro) even with anti-spam off', async () => {
    store.updateGroup(GROUP_ID, {
      plan: 'pro',
      subscriptionEndsAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    });
    await bot.handleUpdate(groupMessage('hello'));
    expect(store.getMessagesPerDay(GROUP_ID, 1).reduce((a, d) => a + d.count, 0)).toBe(1);
  });

  it('ignores bot messages and commands', async () => {
    store.updateModSettings(GROUP_ID, { antiSpamEnabled: true, bannedWords: ['spam'] });
    await bot.handleUpdate(
      groupMessage('spam', { from: { ...MEMBER_USER, is_bot: true } }),
    );
    expect(callsOf('deleteMessage')).toHaveLength(0);
    await bot.handleUpdate(rulesCommand('supergroup'));
    expect(callsOf('deleteMessage')).toHaveLength(0);
  });
});
