/**
 * New-tools store methods (data layer, Dec 2026).
 *
 * The same suite runs against BOTH backends — SQLite (via createStore)
 * and the JSON fallback (via JsonStore directly) — because the plan
 * requires both to implement every method.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_CAPS } from '../../src/shared/pricing.js';
import type { GiveawayRow, MembershipRow } from '../../src/shared/types.js';
import { createStore, JsonStore, type Store } from '../src/store.js';
import { ADMIN, makeGroup, USER2, USER3, USER4 } from './helpers.js';

const GROUP_ID = -100;

function dayString(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function makeGiveaway(groupId: number): Omit<GiveawayRow, 'id'> {
  const now = new Date().toISOString();
  return {
    groupId,
    title: 'Test giveaway',
    description: '',
    winnerCount: 1,
    reserveCount: 0,
    deadlineAt: isoDaysAgo(-1),
    requiredChannels: [],
    minMembershipDays: 0,
    excludeRecentWinners: false,
    seedCommitment: 'abc',
    seed: 'seed',
    status: 'active',
    winnerIds: [],
    reserveIds: [],
    drawnAt: null,
    listHash: null,
    publicToken: `token-${groupId}-${Math.random()}`,
    cancelReason: null,
    createdBy: ADMIN.id,
    createdAt: now,
  };
}

const backends: Array<{
  name: string;
  make: (dir: string) => Store;
}> = [
  { name: 'sqlite', make: (dir) => createStore(dir) },
  { name: 'json', make: (dir) => new JsonStore(join(dir, 'store.json')) },
];

describe.each(backends)('store tools ($name)', ({ make }) => {
  let dir = '';
  let store: Store;

  const fresh = (): void => {
    dir = mkdtempSync(join(tmpdir(), 'admin-tools-tools-test-'));
    store = make(dir);
    store.upsertGroup(makeGroup({ id: GROUP_ID }));
    store.upsertUser({ id: ADMIN.id, firstName: ADMIN.firstName });
    store.upsertUser({ id: USER2.id, firstName: USER2.firstName });
    store.upsertUser({ id: USER3.id, firstName: USER3.firstName });
    store.upsertUser({ id: USER4.id, firstName: USER4.firstName });
  };

  const cleanup = (): void => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  };

  it('mod settings: getModSettings creates the defaults row', () => {
    fresh();
    try {
      const s = store.getModSettings(GROUP_ID);
      expect(s.groupId).toBe(GROUP_ID);
      expect(s.antiSpamEnabled).toBe(false);
      expect(s.verifyNewMembers).toBe(false);
      expect(s.newMemberGraceHours).toBe(24);
      expect(s.restrictLinksNewMembers).toBe(true);
      expect(s.floodMaxMessages).toBe(5);
      expect(s.floodWindowSeconds).toBe(10);
      expect(s.warnThreshold).toBe(3);
      expect(s.warnAction).toBe('mute');
      expect(s.muteMinutes).toBe(60);
      expect(s.bannedWords).toEqual([]);
      expect(s.lockdown).toBe(false);
      expect(s.welcomeEnabled).toBe(false);
      expect(s.welcomeText).toBe('');
      expect(s.rulesText).toBe('');
      expect(s.faqEnabled).toBe(false);
      expect(s.paidMembershipEnabled).toBe(false);
      expect(s.membershipPriceStars).toBe(50);
      expect(s.membershipDays).toBe(30);
      expect(s.inviteContestEnabled).toBe(false);
      expect(s.inviteContestEndsAt).toBeNull();
      // A second read returns the stored row, not fresh defaults.
      const again = store.getModSettings(GROUP_ID);
      expect(again).toEqual(s);
    } finally {
      cleanup();
    }
  });

  it('mod settings: updateModSettings patches and returns the row', () => {
    fresh();
    try {
      const updated = store.updateModSettings(GROUP_ID, {
        antiSpamEnabled: true,
        floodMaxMessages: 10,
        bannedWords: ['spam', 'scam'],
        warnAction: 'ban',
      });
      expect(updated.antiSpamEnabled).toBe(true);
      expect(updated.floodMaxMessages).toBe(10);
      expect(updated.bannedWords).toEqual(['spam', 'scam']);
      expect(updated.warnAction).toBe('ban');
      // Untouched fields keep their defaults.
      expect(updated.warnThreshold).toBe(3);
      expect(updated.muteMinutes).toBe(60);
      // Update on a group with no row yet creates the defaults first.
      const other = store.updateModSettings(-999, { lockdown: true });
      expect(other.groupId).toBe(-999);
      expect(other.lockdown).toBe(true);
      expect(other.antiSpamEnabled).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('warnings: add / list newest-first / count per user', () => {
    fresh();
    try {
      const id1 = store.addModWarning({
        groupId: GROUP_ID,
        userId: USER2.id,
        reason: 'banned word',
        action: null,
        warnedBy: ADMIN.id,
      });
      const id2 = store.addModWarning({
        groupId: GROUP_ID,
        userId: USER2.id,
        reason: 'flood',
        action: 'mute',
        warnedBy: ADMIN.id,
      });
      expect(id2).toBeGreaterThan(id1);
      expect(store.countWarnings(GROUP_ID, USER2.id)).toBe(2);
      expect(store.countWarnings(GROUP_ID, USER3.id)).toBe(0);
      const listed = store.listModWarnings(GROUP_ID, 10);
      expect(listed).toHaveLength(2);
      expect(listed[0].id).toBe(id2);
      expect(listed[0].reason).toBe('flood');
      expect(listed[0].action).toBe('mute');
      expect(listed[1].reason).toBe('banned word');
      expect(store.listModWarnings(GROUP_ID, 1)).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it('mod log: add / list newest-first with limit', () => {
    fresh();
    try {
      store.addModLog({
        groupId: GROUP_ID,
        actorUserId: ADMIN.id,
        action: 'mute',
        targetUserId: USER2.id,
        detail: 'flood',
      });
      store.addModLog({
        groupId: GROUP_ID,
        actorUserId: ADMIN.id,
        action: 'lockdown_on',
        targetUserId: null,
        detail: '',
      });
      const entries = store.listModLog(GROUP_ID, 100);
      expect(entries).toHaveLength(2);
      expect(entries[0].action).toBe('lockdown_on');
      expect(entries[0].targetUserId).toBeNull();
      expect(entries[1].action).toBe('mute');
      expect(entries[1].targetUserId).toBe(USER2.id);
      expect(store.listModLog(GROUP_ID, 1)).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it('faq: create / list oldest-first / delete', () => {
    fresh();
    try {
      const id1 = store.createFaqRule({
        groupId: GROUP_ID,
        keywords: ['price', 'cost'],
        reply: 'See the pinned post.',
        createdBy: ADMIN.id,
      });
      const id2 = store.createFaqRule({
        groupId: GROUP_ID,
        keywords: ['rules'],
        reply: 'Be nice.',
        createdBy: ADMIN.id,
      });
      const rules = store.listFaqRules(GROUP_ID);
      expect(rules).toHaveLength(2);
      expect(rules[0].id).toBe(id1);
      expect(rules[0].keywords).toEqual(['price', 'cost']);
      expect(rules[1].id).toBe(id2);
      store.deleteFaqRule(id1);
      expect(store.listFaqRules(GROUP_ID).map((r) => r.id)).toEqual([id2]);
      // Deleting a missing id is a no-op.
      store.deleteFaqRule(999_999);
      expect(store.listFaqRules(GROUP_ID)).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it('message stats: increment + per-day counts, zero-filled', () => {
    fresh();
    try {
      const today = dayString(0);
      const yesterday = dayString(1);
      store.incrementMessageCount(GROUP_ID, USER2.id, today);
      store.incrementMessageCount(GROUP_ID, USER2.id, today);
      store.incrementMessageCount(GROUP_ID, USER2.id, today);
      store.incrementMessageCount(GROUP_ID, USER3.id, yesterday, 5);
      const perDay = store.getMessagesPerDay(GROUP_ID, 3);
      expect(perDay).toHaveLength(3);
      expect(perDay[0]).toEqual({ day: dayString(2), count: 0 });
      expect(perDay[1]).toEqual({ day: yesterday, count: 1 });
      expect(perDay[2]).toEqual({ day: today, count: 3 });
    } finally {
      cleanup();
    }
  });

  it('analytics: top members ordered by count, busy hours by UTC hour', () => {
    fresh();
    try {
      const today = dayString(0);
      store.incrementMessageCount(GROUP_ID, USER2.id, today, 3);
      store.incrementMessageCount(GROUP_ID, USER2.id, today, 3);
      store.incrementMessageCount(GROUP_ID, USER2.id, today, 15);
      store.incrementMessageCount(GROUP_ID, USER3.id, today, 3);
      // A 10-day-old message is outside a 7-day window.
      store.incrementMessageCount(GROUP_ID, USER3.id, dayString(10), 3);
      const top = store.getTopMembers(GROUP_ID, 7, 10);
      expect(top).toEqual([
        { userId: USER2.id, firstName: 'User Two', count: 3 },
        { userId: USER3.id, firstName: 'User Three', count: 1 },
      ]);
      expect(store.getTopMembers(GROUP_ID, 7, 1)).toHaveLength(1);
      const hours = store.getBusyHours(GROUP_ID, 7);
      expect(hours).toHaveLength(24);
      expect(hours[3]).toEqual({ hour: 3, count: 3 });
      expect(hours[15]).toEqual({ hour: 15, count: 1 });
      expect(hours[0]).toEqual({ hour: 0, count: 0 });
      expect(hours[23]).toEqual({ hour: 23, count: 0 });
    } finally {
      cleanup();
    }
  });

  it('analytics: inactive members are silent in the window, actives excluded', () => {
    fresh();
    try {
      const today = dayString(0);
      const tenDaysAgo = dayString(10);
      // USER2 messaged today -> active, excluded.
      store.incrementMessageCount(GROUP_ID, USER2.id, today);
      // USER3 messaged 10 days ago -> inactive, last active = end of that day.
      store.incrementMessageCount(GROUP_ID, USER3.id, tenDaysAgo, 9);
      // USER4 never messaged but entered a giveaway 5 days ago -> inactive.
      const giveawayId = store.createGiveaway(makeGiveaway(GROUP_ID));
      const enteredAt = isoDaysAgo(5);
      store.addGiveawayEntry({
        giveawayId,
        userId: USER4.id,
        firstName: 'User Four',
        username: null,
        enteredAt,
        status: 'valid',
        ineligibleReason: null,
        claimedAt: null,
        prizeRole: null,
      });
      const inactive = store.getInactiveMembers(GROUP_ID, 7);
      expect(inactive.map((m) => m.userId)).toEqual([USER3.id, USER4.id]);
      expect(inactive[0]).toEqual({
        userId: USER3.id,
        firstName: 'User Three',
        lastActiveAt: `${tenDaysAgo}T23:59:59.999Z`,
      });
      expect(inactive[1]).toEqual({
        userId: USER4.id,
        firstName: 'User Four',
        lastActiveAt: enteredAt,
      });
    } finally {
      cleanup();
    }
  });

  it('scheduled posts: create defaults, get/list/update', () => {
    fresh();
    try {
      expect(store.getScheduledPost(999_999)).toBeNull();
      const id = store.createScheduledPost({
        groupId: GROUP_ID,
        text: 'Hello in an hour',
        sendAt: isoDaysAgo(-1),
        pin: true,
        createdBy: ADMIN.id,
      });
      const post = store.getScheduledPost(id);
      expect(post).not.toBeNull();
      expect(post?.status).toBe('pending');
      expect(post?.sentMessageId).toBeNull();
      expect(post?.pin).toBe(true);
      expect(post?.text).toBe('Hello in an hour');
      const id2 = store.createScheduledPost({
        groupId: GROUP_ID,
        text: 'Later',
        sendAt: isoDaysAgo(-2),
        pin: false,
        createdBy: ADMIN.id,
      });
      // Listed by sendAt ascending (soonest first).
      expect(store.listScheduledPosts(GROUP_ID).map((p) => p.id)).toEqual([id, id2]);
      store.updateScheduledPost(id, { status: 'sent', sentMessageId: 42 });
      expect(store.getScheduledPost(id)?.status).toBe('sent');
      expect(store.getScheduledPost(id)?.sentMessageId).toBe(42);
      store.updateScheduledPost(id, { status: 'cancelled' });
      expect(store.getScheduledPost(id)?.status).toBe('cancelled');
      expect(store.getScheduledPost(id)?.sentMessageId).toBe(42);
    } finally {
      cleanup();
    }
  });

  it('memberships: upsert/get/list, upsert replaces instead of duplicating', () => {
    fresh();
    try {
      expect(store.getMembership(GROUP_ID, USER2.id)).toBeNull();
      const row: MembershipRow = {
        groupId: GROUP_ID,
        userId: USER2.id,
        expiresAt: isoDaysAgo(-30),
        chargeId: 'charge-1',
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      store.upsertMembership(row);
      expect(store.getMembership(GROUP_ID, USER2.id)).toEqual(row);
      // Compute once: calling isoDaysAgo twice can straddle a millisecond
      // boundary and flake the strict equality below.
      const expires60 = isoDaysAgo(-60);
      store.upsertMembership({
        ...row,
        expiresAt: expires60,
        chargeId: 'charge-2',
        status: 'expired',
      });
      const updated = store.getMembership(GROUP_ID, USER2.id);
      expect(updated?.expiresAt).toBe(expires60);
      expect(updated?.status).toBe('expired');
      expect(store.listMemberships(GROUP_ID)).toHaveLength(1);
      store.upsertMembership({
        groupId: GROUP_ID,
        userId: USER3.id,
        expiresAt: isoDaysAgo(-30),
        chargeId: 'charge-3',
        status: 'active',
        createdAt: new Date().toISOString(),
      });
      expect(store.listMemberships(GROUP_ID)).toHaveLength(2);
    } finally {
      cleanup();
    }
  });

  it('invites: record is a no-op for an already-recorded invitee; leaderboard counts', () => {
    fresh();
    try {
      const joinedAt = new Date().toISOString();
      store.recordInvite(GROUP_ID, USER2.id, 10, joinedAt);
      store.recordInvite(GROUP_ID, USER2.id, 11, joinedAt);
      store.recordInvite(GROUP_ID, USER3.id, 12, joinedAt);
      // Same invitee again, from a different inviter: no-op, credit stays.
      store.recordInvite(GROUP_ID, USER3.id, 10, joinedAt);
      const leaders = store.getInviteLeaderboard(GROUP_ID, 10);
      expect(leaders).toEqual([
        { userId: USER2.id, firstName: 'User Two', count: 2 },
        { userId: USER3.id, firstName: 'User Three', count: 1 },
      ]);
      expect(store.getInviteLeaderboard(GROUP_ID, 1)).toHaveLength(1);
      expect(store.getInviteLeaderboard(GROUP_ID, 1)[0].userId).toBe(USER2.id);
      // listInvites: all recorded rows for the group (the duplicate
      // recordInvite above was a no-op, so exactly 3 rows).
      const invites = store.listInvites(GROUP_ID);
      expect(invites).toHaveLength(3);
      expect(invites.map((i) => i.inviteeUserId)).toEqual([10, 11, 12]);
      expect(invites[0].joinedAt).toBe(joinedAt);
      expect(invites[0].inviterUserId).toBe(USER2.id);
      expect(store.listInvites(-999)).toEqual([]);
    } finally {
      cleanup();
    }
  });

  it('privacy: deleteGroupData removes the new tables; deleteUserData removes user rows', () => {
    fresh();
    try {
      store.getModSettings(GROUP_ID);
      store.addModWarning({
        groupId: GROUP_ID,
        userId: USER2.id,
        reason: 'x',
        action: null,
        warnedBy: ADMIN.id,
      });
      store.addModLog({
        groupId: GROUP_ID,
        actorUserId: ADMIN.id,
        action: 'mute',
        targetUserId: USER2.id,
        detail: '',
      });
      store.createFaqRule({
        groupId: GROUP_ID,
        keywords: ['hi'],
        reply: 'hello',
        createdBy: ADMIN.id,
      });
      store.incrementMessageCount(GROUP_ID, USER2.id, dayString(0));
      store.createScheduledPost({
        groupId: GROUP_ID,
        text: 't',
        sendAt: isoDaysAgo(-1),
        pin: false,
        createdBy: ADMIN.id,
      });
      store.upsertMembership({
        groupId: GROUP_ID,
        userId: USER2.id,
        expiresAt: isoDaysAgo(-30),
        chargeId: 'c1',
        status: 'active',
        createdAt: new Date().toISOString(),
      });
      store.recordInvite(GROUP_ID, USER2.id, 20, new Date().toISOString());
      // deleteUserData removes the user's own rows, keeps group settings.
      store.deleteUserData(USER2.id);
      expect(store.listModWarnings(GROUP_ID, 10)).toHaveLength(0);
      expect(store.getMessagesPerDay(GROUP_ID, 1)).toEqual([
        { day: dayString(0), count: 0 },
      ]);
      expect(store.getMembership(GROUP_ID, USER2.id)).toBeNull();
      expect(store.getInviteLeaderboard(GROUP_ID, 10)).toHaveLength(0);
      expect(store.getModSettings(GROUP_ID).antiSpamEnabled).toBe(false);
      // deleteGroupData removes everything for the group.
      store.deleteGroupData(GROUP_ID);
      expect(store.listModLog(GROUP_ID, 10)).toHaveLength(0);
      expect(store.listFaqRules(GROUP_ID)).toHaveLength(0);
      expect(store.listScheduledPosts(GROUP_ID)).toHaveLength(0);
      // Settings are recreated as defaults on next read.
      expect(store.getModSettings(GROUP_ID).antiSpamEnabled).toBe(false);
    } finally {
      cleanup();
    }
  });
});

describe('plan caps for the new tools', () => {
  it('free: analytics/scheduled/membership/invite-contest off, FAQ capped at 10', () => {
    expect(PLAN_CAPS.free.analytics).toBe(false);
    expect(PLAN_CAPS.free.scheduledPosts).toBe(false);
    expect(PLAN_CAPS.free.paidMembershipConfig).toBe(false);
    expect(PLAN_CAPS.free.inviteContest).toBe(false);
    expect(PLAN_CAPS.free.faqRulesLimit).toBe(10);
  });

  it('pro: all new tools on, FAQ unlimited', () => {
    expect(PLAN_CAPS.pro.analytics).toBe(true);
    expect(PLAN_CAPS.pro.scheduledPosts).toBe(true);
    expect(PLAN_CAPS.pro.paidMembershipConfig).toBe(true);
    expect(PLAN_CAPS.pro.inviteContest).toBe(true);
    expect(PLAN_CAPS.pro.faqRulesLimit).toBe(Number.POSITIVE_INFINITY);
  });
});
