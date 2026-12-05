import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createEvent,
  createGiveaway,
  createPoll,
  enterGiveaway,
  parseGiveawayInput,
  setRsvp,
} from '../src/services.js';
import type { Store } from '../src/store.js';
import { runDueJobs } from '../src/worker.js';
import { ADMIN, FakeTelegramApi, USER2, USER3, USER4, makeGroup, tempStore } from './helpers.js';

let store: Store;
let cleanup: () => void;
let api: FakeTelegramApi;

beforeEach(() => {
  ({ store, cleanup } = tempStore());
  api = new FakeTelegramApi();
  store.upsertGroup(makeGroup());
  for (const u of [ADMIN, USER2, USER3, USER4]) store.upsertUser(u);
});

afterEach(() => cleanup());

describe('runDueJobs', () => {
  it('runs a due giveaway draw and marks the job done', async () => {
    const group = store.getGroup(-100)!;
    const deadline = new Date(Date.now() + 10 * 60 * 1000);
    const g = createGiveaway(
      store,
      group,
      ADMIN.id,
      parseGiveawayInput(
        { title: 'Prize', winnerCount: 1, reserveCount: 1, deadlineAt: deadline.toISOString() },
        new Date(),
      ),
    );
    await enterGiveaway(store, api, g, USER2);
    await enterGiveaway(store, api, g, USER3);
    const stats = await runDueJobs(store, api, {
      now: new Date(deadline.getTime() + 1000),
      retryDelayMs: 0,
    });
    expect(stats.drawn).toBe(1);
    expect(store.getGiveaway(g.id)?.status).toBe('drawn');
    expect(store.getGiveaway(g.id)?.winnerIds).toHaveLength(1);
    // Winner got a private notification (best effort).
    expect(api.sent.some((m) => m.chatId === store.getGiveaway(g.id)!.winnerIds[0])).toBe(true);
    // Re-running is a no-op: the draw job is done, the replacement job is not yet due.
    const again = await runDueJobs(store, api, {
      now: new Date(deadline.getTime() + 2000),
      retryDelayMs: 0,
    });
    expect(again.drawn).toBe(0);
  });

  it('defers a draw when Telegram is down and retries it later', async () => {
    const group = store.getGroup(-100)!;
    const deadline = new Date(Date.now() + 10 * 60 * 1000);
    const g = createGiveaway(
      store,
      group,
      ADMIN.id,
      parseGiveawayInput(
        { title: 'Prize', winnerCount: 1, deadlineAt: deadline.toISOString() },
        new Date(),
      ),
    );
    await enterGiveaway(store, api, g, USER2);
    api.failMembershipChecks = true;
    const stats = await runDueJobs(store, api, {
      now: new Date(deadline.getTime() + 1000),
      retryDelayMs: 0,
    });
    expect(stats.deferred).toBe(1);
    expect(store.getGiveaway(g.id)?.status).toBe('frozen');
    // Admin was notified about the delay.
    expect(api.sent.some((m) => m.chatId === ADMIN.id)).toBe(true);
    // 5 minutes later, with Telegram back, the draw runs.
    api.failMembershipChecks = false;
    const retry = await runDueJobs(store, api, {
      now: new Date(deadline.getTime() + 6 * 60 * 1000),
      retryDelayMs: 0,
    });
    expect(retry.drawn).toBe(1);
    expect(store.getGiveaway(g.id)?.status).toBe('drawn');
  });

  it('closes a due poll', async () => {
    const group = store.getGroup(-100)!;
    const deadline = new Date(Date.now() + 60 * 60 * 1000);
    const poll = createPoll(store, group, ADMIN.id, {
      kind: 'single',
      question: 'Q?',
      options: ['A', 'B'],
      maxChoices: 1,
      correctOption: null,
      explanation: '',
      anonymous: false,
      deadlineAt: deadline,
    });
    const stats = await runDueJobs(store, api, {
      now: new Date(deadline.getTime() + 1000),
      retryDelayMs: 0,
    });
    expect(stats.pollsClosed).toBe(1);
    expect(store.getPoll(poll.id)?.closed).toBe(true);
  });

  it('sends event reminders only to coming/maybe, once per reminder', async () => {
    const group = store.getGroup(-100)!;
    const startsAt = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const event = createEvent(store, group, ADMIN.id, {
      title: 'Call',
      description: '',
      startsAt,
      location: '',
      link: '',
      capacity: 0,
    });
    setRsvp(store, event, USER2, 'coming');
    setRsvp(store, event, USER3, 'maybe');
    setRsvp(store, event, USER4, 'not_coming');
    const stats = await runDueJobs(store, api, {
      now: new Date(startsAt.getTime() - 24 * 60 * 60 * 1000 + 60_000),
      retryDelayMs: 0,
    });
    expect(stats.remindersSent).toBe(2);
    expect(api.sent.map((m) => m.chatId).sort()).toEqual([USER2.id, USER3.id]);
  });

  it('drops leavers at event start and promotes from the waitlist', async () => {
    const group = store.getGroup(-100)!;
    const startsAt = new Date(Date.now() + 61 * 60 * 1000);
    const event = createEvent(store, group, ADMIN.id, {
      title: 'Call',
      description: '',
      startsAt,
      location: '',
      link: '',
      capacity: 1,
    });
    setRsvp(store, event, USER2, 'coming');
    setRsvp(store, event, USER3, 'coming'); // waitlisted
    api.setMember(-100, USER2.id, { status: 'left' });
    const stats = await runDueJobs(store, api, {
      now: new Date(startsAt.getTime() + 1000),
      retryDelayMs: 0,
    });
    expect(store.getEventRsvp(event.id, USER2.id)).toBeNull();
    expect(store.getEventRsvp(event.id, USER3.id)?.status).toBe('coming');
    expect(stats.promotions).toBe(1);
  });
});
