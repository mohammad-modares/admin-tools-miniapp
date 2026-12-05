import { describe, expect, it } from 'vitest';
import { quizPoints } from '../../src/shared/scoring.js';
import { PLAN_CAPS, PRO_PRICE_STARS, TRIAL_DAYS, WINNER_CLAIM_HOURS } from '../../src/shared/pricing.js';

describe('quizPoints', () => {
  it('wrong answer is always 0, however fast', () => {
    expect(quizPoints(false, 0)).toBe(0);
    expect(quizPoints(false, 1000)).toBe(0);
  });

  it('instant correct answer gets the full speed bonus', () => {
    expect(quizPoints(true, 0)).toBe(150);
  });

  it('faster correct answers beat slower ones', () => {
    expect(quizPoints(true, 1000)).toBeGreaterThan(quizPoints(true, 20_000));
    expect(quizPoints(true, 20_000)).toBeGreaterThan(quizPoints(true, 29_999));
  });

  it('the speed bonus is fully decayed at the 30 s cap', () => {
    expect(quizPoints(true, 30_000)).toBe(100);
    expect(quizPoints(true, 60_000)).toBe(100);
    expect(quizPoints(true, -500)).toBe(150);
  });
});

describe('pricing', () => {
  it('Pro costs 150 Stars, trial is 7 days, claim window is 48 h', () => {
    expect(PRO_PRICE_STARS).toBe(150);
    expect(TRIAL_DAYS).toBe(7);
    expect(WINNER_CLAIM_HOURS).toBe(48);
  });

  it('free caps are tighter than Pro on every tool', () => {
    expect(PLAN_CAPS.free.maxActiveGiveaways).toBe(1);
    expect(PLAN_CAPS.free.maxGiveawayParticipants).toBe(100);
    expect(PLAN_CAPS.free.maxActivePolls).toBe(2);
    expect(PLAN_CAPS.free.maxActiveEvents).toBe(1);
    expect(PLAN_CAPS.free.csvExport).toBe(false);
    expect(PLAN_CAPS.free.cumulativeQuizLeaderboard).toBe(false);
    expect(PLAN_CAPS.pro.maxActiveGiveaways).toBe(Number.POSITIVE_INFINITY);
    expect(PLAN_CAPS.pro.maxGiveawayParticipants).toBe(10_000);
    expect(PLAN_CAPS.pro.csvExport).toBe(true);
    expect(PLAN_CAPS.pro.cumulativeQuizLeaderboard).toBe(true);
  });
});
