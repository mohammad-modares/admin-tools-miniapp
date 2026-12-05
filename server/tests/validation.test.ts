import { describe, expect, it } from 'vitest';
import { parseEventInput, parseGiveawayInput, parsePollInput } from '../src/services.js';

const now = new Date('2026-12-05T12:00:00.000Z');

function deadline(minutes: number): string {
  return new Date(now.getTime() + minutes * 60 * 1000).toISOString();
}

describe('giveaway validation', () => {
  const base = {
    title: 'Prize',
    winnerCount: 1,
    deadlineAt: deadline(60),
  };

  it('accepts a minimal valid giveaway', () => {
    const parsed = parseGiveawayInput(base, now);
    expect(parsed.title).toBe('Prize');
    expect(parsed.reserveCount).toBe(0);
    expect(parsed.requiredChannels).toEqual([]);
  });

  it('rejects empty / over-long titles and descriptions', () => {
    expect(() => parseGiveawayInput({ ...base, title: '' }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, title: 'x'.repeat(129) }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, description: 'x'.repeat(513) }, now)).toThrow();
  });

  it('rejects winner/reserve counts outside 1–20 / 0–5', () => {
    expect(() => parseGiveawayInput({ ...base, winnerCount: 0 }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, winnerCount: 21 }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, reserveCount: 6 }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, reserveCount: -1 }, now)).toThrow();
  });

  it('rejects deadlines sooner than 10 min or later than 30 days', () => {
    expect(() => parseGiveawayInput({ ...base, deadlineAt: deadline(9) }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, deadlineAt: deadline(60 * 24 * 31) }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, deadlineAt: deadline(10) }, now)).not.toThrow();
  });

  it('rejects more than 3 channels and bad usernames', () => {
    expect(() =>
      parseGiveawayInput({ ...base, requiredChannels: ['a', 'b', 'c', 'd'] }, now),
    ).toThrow();
    expect(() => parseGiveawayInput({ ...base, requiredChannels: ['@bad'] }, now)).toThrow();
    expect(() => parseGiveawayInput({ ...base, requiredChannels: ['bad-name'] }, now)).toThrow();
    expect(() =>
      parseGiveawayInput({ ...base, requiredChannels: ['ok_name1'] }, now),
    ).not.toThrow();
  });
});

describe('poll validation', () => {
  const base = {
    kind: 'single' as const,
    question: 'Pick one?',
    options: ['A', 'B'],
    deadlineAt: deadline(60),
  };

  it('accepts single, multiple and quiz polls', () => {
    expect(parsePollInput(base, now).kind).toBe('single');
    expect(
      parsePollInput({ ...base, kind: 'multiple', maxChoices: 2 }, now).maxChoices,
    ).toBe(2);
    expect(
      parsePollInput({ ...base, kind: 'quiz', correctOption: 1 }, now).correctOption,
    ).toBe(1);
  });

  it('rejects bad option counts and over-long options/questions', () => {
    expect(() => parsePollInput({ ...base, options: ['A'] }, now)).toThrow();
    expect(() => parsePollInput({ ...base, options: Array(11).fill('x') }, now)).toThrow();
    expect(() => parsePollInput({ ...base, options: ['A', 'x'.repeat(101)] }, now)).toThrow();
    expect(() => parsePollInput({ ...base, question: 'x'.repeat(301) }, now)).toThrow();
  });

  it('quiz requires a valid correctOption; single/multiple forbid one', () => {
    expect(() => parsePollInput({ ...base, kind: 'quiz' }, now)).toThrow();
    expect(() => parsePollInput({ ...base, kind: 'quiz', correctOption: 2 }, now)).toThrow();
    expect(() => parsePollInput({ ...base, correctOption: 0 }, now)).toThrow();
    expect(() => parsePollInput({ ...base, maxChoices: 2 }, now)).toThrow();
  });

  it('rejects deadlines in the past or beyond 30 days', () => {
    expect(() =>
      parsePollInput({ ...base, deadlineAt: new Date(now.getTime() - 1000).toISOString() }, now),
    ).toThrow();
    expect(() => parsePollInput({ ...base, deadlineAt: deadline(60 * 24 * 31) }, now)).toThrow();
  });
});

describe('event validation', () => {
  const base = {
    title: 'Call',
    startsAt: deadline(120),
  };

  it('accepts a minimal valid event', () => {
    const parsed = parseEventInput(base, now);
    expect(parsed.capacity).toBe(0);
  });

  it('rejects empty title, past start and negative capacity', () => {
    expect(() => parseEventInput({ ...base, title: '' }, now)).toThrow();
    expect(() => parseEventInput({ ...base, title: 'x'.repeat(129) }, now)).toThrow();
    expect(() =>
      parseEventInput({ ...base, startsAt: new Date(now.getTime() - 1000).toISOString() }, now),
    ).toThrow();
    expect(() => parseEventInput({ ...base, capacity: -1 }, now)).toThrow();
    expect(() => parseEventInput({ ...base, capacity: 1.5 }, now)).toThrow();
  });
});
