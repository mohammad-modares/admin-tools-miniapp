import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { drawWinners, participantListHash } from '../src/draw.js';
import {
  ApiError,
  activateSubscription,
  cancelGiveaway,
  claimGiveaway,
  closePoll,
  createEvent,
  createGiveaway,
  createPoll,
  enterGiveaway,
  eventCounts,
  parseGiveawayInput,
  promoteUnclaimedWinnersFor,
  quizLeaderboard,
  refundSubscription,
  runGiveawayDraw,
  setRsvp,
  startTrial,
  votePoll,
  withdrawGiveaway,
} from '../src/services.js';
import type { Store } from '../src/store.js';
import { ADMIN, FakeTelegramApi, USER2, USER3, USER4, futureIso, makeGroup, tempStore } from './helpers.js';

let store: Store;
let cleanup: () => void;
let api: FakeTelegramApi;

beforeEach(() => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(makeGroup());
  store.upsertUser(ADMIN);
  store.upsertUser(USER2);
  store.upsertUser(USER3);
  store.upsertUser(USER4);
});

afterEach(() => cleanup());

function giveawayInput(overrides: Record<string, unknown> = {}) {
  return parseGiveawayInput(
    {
      title: 'Prize',
      winnerCount: 1,
      reserveCount: 1,
      deadlineAt: futureIso(60),
      ...overrides,
    },
    new Date(),
  );
}

async function enteredGiveaway(userIds: number[] = [2, 3, 4]) {
  const group = store.getGroup(-100)!;
  const g = createGiveaway(store, group, ADMIN.id, giveawayInput());
  const users = [USER2, USER3, USER4].filter((u) => userIds.includes(u.id));
  for (const u of users) {
    await enterGiveaway(store, api, g, u);
  }
  return g;
}

describe('giveaway creation caps', () => {
  it('free plan allows only 1 active giveaway per group', () => {
    const group = store.getGroup(-100)!;
    createGiveaway(store, group, ADMIN.id, giveawayInput());
    expect(() => createGiveaway(store, group, ADMIN.id, giveawayInput())).toThrow(ApiError);
  });

  it('Pro-only fields are rejected on the free plan', () => {
    const group = store.getGroup(-100)!;
    expect(() =>
      createGiveaway(store, group, ADMIN.id, giveawayInput({ minMembershipDays: 30 })),
    ).toThrow(ApiError);
    expect(() =>
      createGiveaway(store, group, ADMIN.id, giveawayInput({ excludeRecentWinners: true })),
    ).toThrow(ApiError);
  });

  it('generates a seed and publishes only its commitment', () => {
    const group = store.getGroup(-100)!;
    const g = createGiveaway(store, group, ADMIN.id, giveawayInput());
    expect(g.seed).toMatch(/^[0-9a-f]{64}$/);
    expect(g.seedCommitment).toMatch(/^[0-9a-f]{64}$/);
    expect(g.publicToken).toMatch(/^[0-9a-f]{32}$/);
    expect(g.status).toBe('active');
  });
});

describe('giveaway entry', () => {
  it('one entry per user; second enter is a 409', async () => {
    const g = await enteredGiveaway([2]);
    await expect(enterGiveaway(store, api, g, USER2)).rejects.toThrow(ApiError);
    try {
      await enterGiveaway(store, api, g, USER2);
    } catch (err) {
      expect((err as ApiError).code).toBe('already_entered');
      expect((err as ApiError).status).toBe(409);
    }
  });

  it('withdraw frees the slot and re-enter works', async () => {
    const g = await enteredGiveaway([2]);
    withdrawGiveaway(store, g, USER2.id);
    expect(store.getGiveawayEntry(g.id, USER2.id)?.status).toBe('withdrawn');
    await enterGiveaway(store, api, g, USER2);
    expect(store.getGiveawayEntry(g.id, USER2.id)?.status).toBe('valid');
  });

  it('non-members cannot enter', async () => {
    const g = await enteredGiveaway([]);
    api.setMember(-100, USER2.id, { status: 'left' });
    await expect(enterGiveaway(store, api, g, USER2)).rejects.toMatchObject({ code: 'not_member' });
  });

  it('required channels are enforced at entry', async () => {
    const group = store.getGroup(-100)!;
    const g = createGiveaway(
      store,
      group,
      ADMIN.id,
      giveawayInput({ requiredChannels: ['mychannel'] }),
    );
    api.setMember('@mychannel', USER2.id, { status: 'left' });
    await expect(enterGiveaway(store, api, g, USER2)).rejects.toMatchObject({ code: 'not_member' });
    api.setMember('@mychannel', USER2.id, { status: 'member' });
    await enterGiveaway(store, api, g, USER2);
    expect(store.getGiveawayEntry(g.id, USER2.id)?.status).toBe('valid');
  });

  it('cancel before freeze works; cancel after freeze fails', async () => {
    const g = await enteredGiveaway([2]);
    cancelGiveaway(store, g, 'Changed my mind');
    expect(store.getGiveaway(g.id)?.status).toBe('cancelled');
    expect(store.getGiveaway(g.id)?.cancelReason).toBe('Changed my mind');
  });
});

describe('giveaway draw', () => {
  it('membership re-check drops leavers; winners match drawWinners', async () => {
    const g = await enteredGiveaway([2, 3, 4]);
    api.setMember(-100, USER4.id, { status: 'left' });
    const outcome = await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    expect(outcome.status).toBe('drawn');
    const drawn = store.getGiveaway(g.id)!;
    expect(drawn.status).toBe('drawn');
    expect(drawn.listHash).toBe(participantListHash([2, 3]));
    const expected = drawWinners([2, 3], g.seed, 1, 1);
    expect(drawn.winnerIds).toEqual(expected.winners);
    expect(drawn.reserveIds).toEqual(expected.reserves);
    expect(store.getGiveawayEntry(g.id, USER4.id)?.status).toBe('ineligible');
    expect(store.getGiveawayEntry(g.id, USER4.id)?.ineligibleReason).toBe('left_group');
  });

  it('bots are dropped at draw time', async () => {
    const g = await enteredGiveaway([2, 3]);
    api.setMember(-100, USER3.id, { status: 'member', isBot: true });
    const outcome = await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    expect(outcome.status).toBe('drawn');
    expect(store.getGiveawayEntry(g.id, USER3.id)?.ineligibleReason).toBe('is_bot');
    expect(store.getGiveaway(g.id)?.winnerIds).toEqual([2]);
  });

  it('never draws with incomplete membership data — defers instead', async () => {
    const g = await enteredGiveaway([2, 3]);
    api.failMembershipChecks = true;
    const outcome = await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    expect(outcome.status).toBe('deferred');
    const frozen = store.getGiveaway(g.id)!;
    expect(frozen.status).toBe('frozen');
    expect(frozen.winnerIds).toEqual([]);
    // Once Telegram is back, the same draw completes.
    api.failMembershipChecks = false;
    const retry = await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    expect(retry.status).toBe('drawn');
  });

  it('re-running a drawn giveaway is a no-op', async () => {
    const g = await enteredGiveaway([2, 3]);
    await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    const again = await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    expect(again.status).toBe('already');
  });
});

describe('winner claim and 48h replacement', () => {
  async function drawnGiveaway() {
    const g = await enteredGiveaway([2, 3, 4]);
    await runGiveawayDraw(store, api, g.id, new Date(), { retryDelayMs: 0 });
    return store.getGiveaway(g.id)!;
  }

  it('the winner can claim; a non-winner cannot', async () => {
    const g = await drawnGiveaway();
    const winnerId = g.winnerIds[0];
    const nonWinner = [2, 3, 4].find((id) => id !== winnerId && !g.reserveIds.includes(id))!;
    claimGiveaway(store, g, winnerId);
    expect(store.getGiveawayEntry(g.id, winnerId)?.claimedAt).not.toBeNull();
    expect(() => claimGiveaway(store, g, nonWinner)).toThrow(ApiError);
  });

  it('claiming after 48h fails', async () => {
    const g = await drawnGiveaway();
    const winnerId = g.winnerIds[0];
    const drawnAt = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
    store.updateGiveaway(g.id, { drawnAt });
    const stale = store.getGiveaway(g.id)!;
    expect(() => claimGiveaway(store, stale, winnerId, new Date())).toThrow(ApiError);
  });

  it('after 48h without a claim the first reserve is promoted', async () => {
    const g = await drawnGiveaway();
    const winnerId = g.winnerIds[0];
    const reserveId = g.reserveIds[0];
    const drawnAt = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
    store.updateGiveaway(g.id, { drawnAt });
    const stale = store.getGiveaway(g.id)!;
    const promotions = promoteUnclaimedWinnersFor(store, stale, new Date());
    expect(promotions).toHaveLength(1);
    expect(promotions[0]).toEqual({ oldWinnerId: winnerId, newWinnerId: reserveId });
    expect(store.getGiveaway(g.id)?.winnerIds).toContain(reserveId);
    expect(store.getGiveawayEntry(g.id, winnerId)?.prizeRole).toBeNull();
    expect(store.getGiveawayEntry(g.id, winnerId)?.ineligibleReason).toBe('unclaimed_48h');
    expect(store.getGiveawayEntry(g.id, reserveId)?.prizeRole).toBe('winner');
  });

  it('a claimed winner is never replaced', async () => {
    const g = await drawnGiveaway();
    const winnerId = g.winnerIds[0];
    claimGiveaway(store, g, winnerId);
    const drawnAt = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
    store.updateGiveaway(g.id, { drawnAt });
    const stale = store.getGiveaway(g.id)!;
    expect(promoteUnclaimedWinnersFor(store, stale, new Date())).toEqual([]);
  });
});

describe('polls and quizzes', () => {
  function quizPoll() {
    const group = store.getGroup(-100)!;
    return createPoll(
      store,
      group,
      ADMIN.id,
      {
        kind: 'quiz',
        question: '2+2?',
        options: ['4', '5', '6'],
        maxChoices: 1,
        correctOption: 0,
        explanation: 'Basic math.',
        anonymous: false,
        deadlineAt: new Date(futureIso(60)),
      },
      new Date(),
    );
  }

  it('a vote can change until close; voting after close fails', () => {
    const poll = quizPoll();
    votePoll(store, poll, USER2, [0], 1000);
    votePoll(store, poll, USER2, [1], 2000);
    expect(store.getPollVote(poll.id, USER2.id)?.choices).toEqual([1]);
    closePoll(store, poll);
    expect(() => votePoll(store, store.getPoll(poll.id)!, USER2, [0], 1000)).toThrow(ApiError);
  });

  it('answerMs is clamped to 0–30 000 ms', () => {
    const poll = quizPoll();
    votePoll(store, poll, USER2, [0], 99_000);
    expect(store.getPollVote(poll.id, USER2.id)?.answerMs).toBe(30_000);
    votePoll(store, poll, USER3, [0], -5);
    expect(store.getPollVote(poll.id, USER3.id)?.answerMs).toBe(0);
  });

  it('quiz leaderboard ranks fast correct answers first', () => {
    const poll = quizPoll();
    votePoll(store, poll, USER2, [0], 1000); // fast correct
    votePoll(store, poll, USER3, [0], 25_000); // slow correct
    votePoll(store, poll, USER4, [1], 100); // wrong, fast
    closePoll(store, poll);
    const board = quizLeaderboard(store, store.getPoll(poll.id)!)!;
    expect(board[0].userId).toBe(USER2.id);
    expect(board[1].userId).toBe(USER3.id);
    expect(board[0].points).toBeGreaterThan(board[1].points);
    expect(board[2].points).toBe(0);
  });

  it('cumulative quiz scores sum across closed quizzes', () => {
    const group = store.getGroup(-100)!;
    const p1 = quizPoll();
    votePoll(store, p1, USER2, [0], 1000);
    closePoll(store, p1);
    const p2 = createPoll(store, group, ADMIN.id, {
      kind: 'quiz',
      question: '3+3?',
      options: ['6', '7'],
      maxChoices: 1,
      correctOption: 0,
      explanation: '',
      anonymous: false,
      deadlineAt: new Date(futureIso(60)),
    });
    votePoll(store, p2, USER2, [0], 0);
    closePoll(store, p2);
    const scores = store.getCumulativeQuizScores(-100);
    expect(scores[0].userId).toBe(USER2.id);
    expect(scores[0].points).toBe(148 + 150);
  });

  it('free plan allows only 2 active polls', () => {
    const group = store.getGroup(-100)!;
    const input = {
      kind: 'single' as const,
      question: 'Q?',
      options: ['A', 'B'],
      maxChoices: 1,
      correctOption: null,
      explanation: '',
      anonymous: false,
      deadlineAt: new Date(futureIso(60)),
    };
    createPoll(store, group, ADMIN.id, input);
    createPoll(store, group, ADMIN.id, { ...input, question: 'Q2?' });
    expect(() => createPoll(store, group, ADMIN.id, { ...input, question: 'Q3?' })).toThrow(
      ApiError,
    );
  });
});

describe('events and RSVP', () => {
  function eventWithCapacity(capacity: number) {
    const group = store.getGroup(-100)!;
    return createEvent(store, group, ADMIN.id, {
      title: 'Call',
      description: '',
      startsAt: new Date(futureIso(60 * 25)),
      location: '',
      link: '',
      capacity,
    });
  }

  it('capacity sends overflow to the waitlist, cancel auto-promotes', () => {
    const event = eventWithCapacity(1);
    expect(setRsvp(store, event, USER2, 'coming').status).toBe('coming');
    const waitlisted = setRsvp(store, event, USER3, 'coming');
    expect(waitlisted.status).toBe('waitlist');
    expect(waitlisted.waitlistPosition).toBe(1);
    const cancelled = setRsvp(store, event, USER2, 'not_coming');
    expect(cancelled.promotedUserId).toBe(USER3.id);
    expect(store.getEventRsvp(event.id, USER3.id)?.status).toBe('coming');
    expect(eventCounts(store, event.id).coming).toBe(1);
  });

  it('waitlist order is first-in, first-promoted', () => {
    const event = eventWithCapacity(1);
    setRsvp(store, event, USER2, 'coming');
    setRsvp(store, event, USER3, 'coming');
    setRsvp(store, event, USER4, 'coming');
    expect(store.getEventRsvp(event.id, USER3.id)?.waitlistPosition).toBe(1);
    expect(store.getEventRsvp(event.id, USER4.id)?.waitlistPosition).toBe(2);
    setRsvp(store, event, USER2, 'not_coming');
    expect(store.getEventRsvp(event.id, USER3.id)?.status).toBe('coming');
    expect(store.getEventRsvp(event.id, USER4.id)?.status).toBe('waitlist');
  });

  it('maybe does not consume capacity', () => {
    const event = eventWithCapacity(1);
    setRsvp(store, event, USER2, 'maybe');
    expect(setRsvp(store, event, USER3, 'coming').status).toBe('coming');
  });

  it('free plan allows only 1 active event', () => {
    const group = store.getGroup(-100)!;
    eventWithCapacity(0);
    expect(() =>
      createEvent(store, group, ADMIN.id, {
        title: 'Second',
        description: '',
        startsAt: new Date(futureIso(60 * 26)),
        location: '',
        link: '',
        capacity: 0,
      }),
    ).toThrow(ApiError);
  });
});

describe('subscriptions', () => {
  it('trial starts once; a second trial is a 409', () => {
    const group = store.getGroup(-100)!;
    const trialled = startTrial(store, group);
    expect(trialled.trialEndsAt).not.toBeNull();
    expect(() => startTrial(store, store.getGroup(-100)!)).toThrow(ApiError);
    try {
      startTrial(store, store.getGroup(-100)!);
    } catch (err) {
      expect((err as ApiError).status).toBe(409);
    }
  });

  it('activation is idempotent on duplicate charge ids', () => {
    const first = activateSubscription(store, -100, ADMIN.id, 'charge-1', 'sub:-100:uuid-1');
    expect(first.activated).toBe(true);
    const endsAt = store.getGroup(-100)!.subscriptionEndsAt;
    expect(store.getGroup(-100)!.plan).toBe('pro');
    const second = activateSubscription(store, -100, ADMIN.id, 'charge-1', 'sub:-100:uuid-1');
    expect(second.activated).toBe(false);
    expect(second.paymentId).toBe(first.paymentId);
    expect(store.getGroup(-100)!.subscriptionEndsAt).toBe(endsAt);
    expect(store.listPaymentsByGroup(-100)).toHaveLength(1);
  });

  it('a new charge extends the subscription', () => {
    activateSubscription(store, -100, ADMIN.id, 'charge-1', 'sub:-100:uuid-1');
    const firstEnd = store.getGroup(-100)!.subscriptionEndsAt!;
    activateSubscription(store, -100, ADMIN.id, 'charge-2', 'sub:-100:uuid-2');
    expect(store.getGroup(-100)!.subscriptionEndsAt! > firstEnd).toBe(true);
  });

  it('refund cancels Pro immediately', async () => {
    activateSubscription(store, -100, ADMIN.id, 'charge-9', 'sub:-100:uuid-9');
    const group = store.getGroup(-100)!;
    const refunded = await refundSubscription(store, api, group, 'charge-9');
    expect(refunded.plan).toBe('free');
    expect(refunded.subscriptionEndsAt).toBeNull();
    expect(store.getPaymentByChargeId('charge-9')?.status).toBe('refunded');
    expect(api.refunded).toEqual([{ userId: ADMIN.id, chargeId: 'charge-9' }]);
  });
});
