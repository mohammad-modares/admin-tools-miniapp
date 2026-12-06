/**
 * Form validation unit tests: the client enforces exactly the limits
 * the server enforces (CONTRACT.md), so an invalid form never reaches
 * the network.
 */
import { describe, expect, it } from 'vitest';
import {
  parseChannels,
  validateEvent,
  validateGiveaway,
  validateMembershipSettings,
  validatePoll,
  validateScheduledPost,
} from './validation';

const future = (ms: number): string =>
  new Date(Date.now() + ms).toISOString();
const past = (ms: number): string => new Date(Date.now() - ms).toISOString();

describe('validateGiveaway', () => {
  const base = {
    title: 'Prize',
    description: '',
    winnerCount: 1,
    reserveCount: 0,
    deadlineAt: future(86_400_000),
    channelsRaw: '',
    minMembershipDays: 0,
    excludeRecentWinners: false,
  };

  it('accepts a valid giveaway', () => {
    expect(validateGiveaway(base)).toBeNull();
    expect(
      validateGiveaway({ ...base, channelsRaw: 'chan1, chan2,chan_3' }),
    ).toBeNull();
  });

  it('rejects an empty or over-long title', () => {
    expect(validateGiveaway({ ...base, title: '' })).toBe('invalid_input');
    expect(validateGiveaway({ ...base, title: '   ' })).toBe('invalid_input');
    expect(validateGiveaway({ ...base, title: 'x'.repeat(129) })).toBe(
      'invalid_input',
    );
    expect(validateGiveaway({ ...base, title: 'x'.repeat(128) })).toBeNull();
  });

  it('rejects a description over 512 chars', () => {
    expect(
      validateGiveaway({ ...base, description: 'x'.repeat(513) }),
    ).toBe('invalid_input');
  });

  it('rejects winner/reserve counts outside 1–20 / 0–5', () => {
    expect(validateGiveaway({ ...base, winnerCount: 0 })).toBe('invalid_input');
    expect(validateGiveaway({ ...base, winnerCount: 21 })).toBe('invalid_input');
    expect(validateGiveaway({ ...base, reserveCount: -1 })).toBe('invalid_input');
    expect(validateGiveaway({ ...base, reserveCount: 6 })).toBe('invalid_input');
    expect(
      validateGiveaway({ ...base, winnerCount: 20, reserveCount: 5 }),
    ).toBeNull();
  });

  it('rejects deadlines under 10 minutes or over 30 days ahead', () => {
    expect(validateGiveaway({ ...base, deadlineAt: future(9 * 60_000) })).toBe(
      'invalid_input',
    );
    expect(validateGiveaway({ ...base, deadlineAt: future(11 * 60_000) })).toBeNull();
    expect(validateGiveaway({ ...base, deadlineAt: future(31 * 86_400_000) })).toBe(
      'invalid_input',
    );
    expect(validateGiveaway({ ...base, deadlineAt: past(60_000) })).toBe(
      'invalid_input',
    );
  });

  it('rejects more than 3 channels or invalid channel names', () => {
    expect(
      validateGiveaway({ ...base, channelsRaw: 'a, b, c, d' }),
    ).toBe('invalid_input');
    expect(validateGiveaway({ ...base, channelsRaw: 'bad-name!' })).toBe(
      'invalid_input',
    );
  });
});

describe('parseChannels', () => {
  it('strips @ and whitespace, keeps up to 3 valid names', () => {
    expect(parseChannels('@chan1, chan_2')).toEqual(['chan1', 'chan_2']);
    expect(parseChannels('')).toEqual([]);
    expect(parseChannels('a,b,c,d')).toBeNull();
    expect(parseChannels('bad name')).toBeNull();
  });
});

describe('validatePoll', () => {
  const base = {
    kind: 'single' as const,
    question: 'Best day?',
    options: ['Monday', 'Friday'],
    maxChoices: 1,
    correctOption: null,
    explanation: '',
    anonymous: false,
    deadlineAt: future(86_400_000),
  };

  it('accepts a valid single-choice poll', () => {
    expect(validatePoll(base)).toBeNull();
  });

  it('rejects fewer than 2 or more than 10 options', () => {
    expect(validatePoll({ ...base, options: ['Only'] })).toBe('invalid_input');
    expect(
      validatePoll({ ...base, options: Array.from({ length: 11 }, (_, i) => `o${i}`) }),
    ).toBe('invalid_input');
    expect(
      validatePoll({ ...base, options: Array.from({ length: 10 }, (_, i) => `o${i}`) }),
    ).toBeNull();
  });

  it('rejects an empty or over-long option or question', () => {
    expect(validatePoll({ ...base, options: ['Ok', ''] })).toBe('invalid_input');
    expect(
      validatePoll({ ...base, options: ['Ok', 'x'.repeat(101)] }),
    ).toBe('invalid_input');
    expect(validatePoll({ ...base, question: '' })).toBe('invalid_input');
    expect(validatePoll({ ...base, question: 'x'.repeat(301) })).toBe(
      'invalid_input',
    );
  });

  it('requires a valid correct option for quizzes', () => {
    const quiz = { ...base, kind: 'quiz' as const };
    expect(validatePoll(quiz)).toBe('invalid_input');
    expect(validatePoll({ ...quiz, correctOption: 0 })).toBeNull();
    expect(validatePoll({ ...quiz, correctOption: 2 })).toBe('invalid_input');
  });

  it('caps maxChoices at the option count for multiple choice', () => {
    const multi = { ...base, kind: 'multiple' as const, maxChoices: 3 };
    expect(validatePoll(multi)).toBe('invalid_input');
    expect(validatePoll({ ...multi, maxChoices: 2 })).toBeNull();
  });

  it('rejects a past deadline or one over 30 days ahead', () => {
    expect(validatePoll({ ...base, deadlineAt: past(1000) })).toBe(
      'invalid_input',
    );
    expect(
      validatePoll({ ...base, deadlineAt: future(31 * 86_400_000) }),
    ).toBe('invalid_input');
  });
});

describe('validateEvent', () => {
  const base = {
    title: 'Community call',
    description: '',
    startsAt: future(86_400_000),
    location: '',
    link: '',
    capacity: 0,
  };

  it('accepts a valid event', () => {
    expect(validateEvent(base)).toBeNull();
    expect(validateEvent({ ...base, capacity: 50 })).toBeNull();
  });

  it('rejects an empty or over-long title and a past start', () => {
    expect(validateEvent({ ...base, title: '' })).toBe('invalid_input');
    expect(validateEvent({ ...base, title: 'x'.repeat(129) })).toBe(
      'invalid_input',
    );
    expect(validateEvent({ ...base, startsAt: past(1000) })).toBe(
      'invalid_input',
    );
  });

  it('rejects a negative capacity', () => {
    expect(validateEvent({ ...base, capacity: -1 })).toBe('invalid_input');
  });
});

describe('validateScheduledPost', () => {
  const base = { text: 'Hello group', sendAt: future(86_400_000) };

  it('accepts a valid scheduled post', () => {
    expect(validateScheduledPost(base)).toBeNull();
    expect(
      validateScheduledPost({ ...base, text: 'x'.repeat(4000) }),
    ).toBeNull();
  });

  it('rejects empty or over-long text', () => {
    expect(validateScheduledPost({ ...base, text: '' })).toBe('invalid_input');
    expect(validateScheduledPost({ ...base, text: '   ' })).toBe(
      'invalid_input',
    );
    expect(validateScheduledPost({ ...base, text: 'x'.repeat(4001) })).toBe(
      'invalid_input',
    );
  });

  it('rejects a past send time or one over 30 days ahead', () => {
    expect(validateScheduledPost({ ...base, sendAt: past(1000) })).toBe(
      'invalid_input',
    );
    expect(
      validateScheduledPost({ ...base, sendAt: future(31 * 86_400_000) }),
    ).toBe('invalid_input');
    expect(
      validateScheduledPost({ ...base, sendAt: future(30 * 86_400_000) }),
    ).toBeNull();
  });
});

describe('validateMembershipSettings', () => {
  const base = { priceStars: 50, days: 30 };

  it('accepts valid price and duration', () => {
    expect(validateMembershipSettings(base)).toBeNull();
    expect(
      validateMembershipSettings({ priceStars: 1, days: 1 }),
    ).toBeNull();
    expect(
      validateMembershipSettings({ priceStars: 10000, days: 365 }),
    ).toBeNull();
  });

  it('rejects a price outside 1–10000 Stars', () => {
    expect(validateMembershipSettings({ ...base, priceStars: 0 })).toBe(
      'invalid_input',
    );
    expect(validateMembershipSettings({ ...base, priceStars: 10001 })).toBe(
      'invalid_input',
    );
    expect(validateMembershipSettings({ ...base, priceStars: 12.5 })).toBe(
      'invalid_input',
    );
  });

  it('rejects a duration outside 1–365 days', () => {
    expect(validateMembershipSettings({ ...base, days: 0 })).toBe(
      'invalid_input',
    );
    expect(validateMembershipSettings({ ...base, days: 366 })).toBe(
      'invalid_input',
    );
  });
});
