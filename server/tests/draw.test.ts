import { describe, expect, it } from 'vitest';
import {
  drawWinners,
  generateSeed,
  participantListHash,
  seedCommitment,
  verifyDraw,
} from '../src/draw.js';

const PARTICIPANTS = [5, 2, 9, 1, 7, 3];

describe('seed commitment', () => {
  it('commitment matches the seed and changes with it', () => {
    const seed = generateSeed();
    expect(seedCommitment(seed)).toBe(seedCommitment(seed));
    expect(seedCommitment(seed)).not.toBe(seedCommitment(generateSeed()));
    expect(seedCommitment(seed)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('participant list hash is order-independent (sorted ids)', () => {
    expect(participantListHash([3, 1, 2])).toBe(participantListHash([1, 2, 3]));
    expect(participantListHash([1, 2])).not.toBe(participantListHash([1, 3]));
  });
});

describe('drawWinners', () => {
  it('is deterministic for the same seed and participants', () => {
    const seed = 'a'.repeat(64);
    const a = drawWinners(PARTICIPANTS, seed, 2, 1);
    const b = drawWinners([...PARTICIPANTS].reverse(), seed, 2, 1);
    expect(a).toEqual(b);
  });

  it('a different seed changes the order', () => {
    const a = drawWinners(PARTICIPANTS, 'a'.repeat(64), 2, 1);
    const b = drawWinners(PARTICIPANTS, 'b'.repeat(64), 2, 1);
    expect(a.winners).not.toEqual(b.winners);
  });

  it('winners + reserves are disjoint and drawn from the participants', () => {
    const { winners, reserves } = drawWinners(PARTICIPANTS, 'c'.repeat(64), 2, 2);
    expect(winners).toHaveLength(2);
    expect(reserves).toHaveLength(2);
    const all = [...winners, ...reserves];
    expect(new Set(all).size).toBe(4);
    for (const id of all) expect(PARTICIPANTS).toContain(id);
  });

  it('caps winners/reserves at the participant count', () => {
    const { winners, reserves } = drawWinners([1, 2], 'd'.repeat(64), 5, 5);
    expect(winners).toHaveLength(2);
    expect(reserves).toHaveLength(0);
  });

  it('verifyDraw round-trips a published draw', () => {
    const seed = generateSeed();
    const { winners, reserves } = drawWinners(PARTICIPANTS, seed, 2, 1);
    expect(verifyDraw(PARTICIPANTS, seed, 2, 1, winners, reserves)).toBe(true);
    expect(verifyDraw(PARTICIPANTS, seed, 2, 1, [...winners].reverse(), reserves)).toBe(false);
    expect(verifyDraw(PARTICIPANTS, generateSeed(), 2, 1, winners, reserves)).toBe(false);
  });
});
