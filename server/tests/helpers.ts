import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GroupRow } from '../../src/shared/types.js';
import { createStore, type Store } from '../src/store.js';
import type { ChatMemberInfo, ChatPermissions, TelegramApi } from '../src/services.js';

/** In-memory fake Telegram API: no network, fully scriptable. */
export class FakeTelegramApi implements TelegramApi {
  /** key `${chatId}:${userId}` → member info; default: ordinary member. */
  members = new Map<string, ChatMemberInfo>();
  /** When set, getChatMember throws (simulates Telegram being down). */
  failMembershipChecks = false;
  sent: Array<{ chatId: number; text: string }> = [];
  edits: Array<{ chatId: number; messageId: number; text: string }> = [];
  refunded: Array<{ userId: number; chargeId: string }> = [];
  refundShouldFail = false;
  /** Bot username returned by getBotUsername (null = unresolvable). */
  botUsername: string | null = 'testbot';
  /** Moderation / membership calls, recorded for assertions. */
  deletedMessages: Array<{ chatId: number; messageId: number }> = [];
  restrictions: Array<{
    chatId: number;
    userId: number;
    permissions: ChatPermissions;
    untilDate?: number;
  }> = [];
  banned: Array<{ chatId: number; userId: number }> = [];
  unbanned: Array<{ chatId: number; userId: number }> = [];
  approvedJoinRequests: Array<{ chatId: number; userId: number }> = [];
  declinedJoinRequests: Array<{ chatId: number; userId: number }> = [];
  /** Pinned messages, recorded for assertions. */
  pinned: Array<{ chatId: number; messageId: number }> = [];
  private nextMessageId = 100;

  setMember(chatId: number | string, userId: number, info: Partial<ChatMemberInfo> & { status: ChatMemberInfo['status'] }): void {
    this.members.set(`${chatId}:${userId}`, {
      isBot: false,
      joinedAt: null,
      ...info,
    });
  }

  async getChatMember(chatId: number | string, userId: number): Promise<ChatMemberInfo | null> {
    if (this.failMembershipChecks) throw new Error('telegram down');
    const found = this.members.get(`${chatId}:${userId}`);
    if (found) return found;
    // Default: ordinary member of everything (group + channels).
    return { status: 'member', isBot: false, joinedAt: null };
  }

  async sendMessage(chatId: number, text: string): Promise<{ messageId: number }> {
    this.sent.push({ chatId, text });
    return { messageId: this.nextMessageId++ };
  }

  async editMessageText(chatId: number, messageId: number, text: string): Promise<void> {
    this.edits.push({ chatId, messageId, text });
  }

  async refundStarPayment(userId: number, telegramPaymentChargeId: string): Promise<boolean> {
    if (this.refundShouldFail) throw new Error('refund failed');
    this.refunded.push({ userId, chargeId: telegramPaymentChargeId });
    return true;
  }

  async getBotUsername(): Promise<string | null> {
    return this.botUsername;
  }

  async deleteMessage(chatId: number, messageId: number): Promise<void> {
    this.deletedMessages.push({ chatId, messageId });
  }

  async restrictChatMember(
    chatId: number,
    userId: number,
    permissions: ChatPermissions,
    untilDate?: number,
  ): Promise<void> {
    this.restrictions.push({ chatId, userId, permissions, untilDate });
  }

  async banChatMember(chatId: number, userId: number): Promise<void> {
    this.banned.push({ chatId, userId });
  }

  async unbanChatMember(chatId: number, userId: number): Promise<void> {
    this.unbanned.push({ chatId, userId });
  }

  async approveChatJoinRequest(chatId: number, userId: number): Promise<void> {
    this.approvedJoinRequests.push({ chatId, userId });
  }

  async declineChatJoinRequest(chatId: number, userId: number): Promise<void> {
    this.declinedJoinRequests.push({ chatId, userId });
  }

  async pinChatMessage(chatId: number, messageId: number): Promise<void> {
    this.pinned.push({ chatId, messageId });
  }
}

/** A fresh store backed by a temp dir (SQLite when available). */
export function tempStore(): { store: Store; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'admin-tools-test-'));
  const store = createStore(dir);
  return {
    store,
    cleanup: () => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function makeGroup(overrides: Partial<GroupRow> = {}): GroupRow {
  return {
    id: -100,
    title: 'Test Group',
    defaultLanguage: 'en',
    timezone: 'UTC',
    plan: 'free',
    subscriptionEndsAt: null,
    trialEndsAt: null,
    status: 'active',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

export const ADMIN = { id: 1, firstName: 'Admin', username: 'admin' };
export const USER2 = { id: 2, firstName: 'User Two', username: 'usertwo' };
export const USER3 = { id: 3, firstName: 'User Three', username: 'userthree' };
export const USER4 = { id: 4, firstName: 'User Four', username: 'userfour' };

export function futureIso(minutes: number): string {
  return new Date(Date.now() + minutes * 60 * 1000).toISOString();
}
