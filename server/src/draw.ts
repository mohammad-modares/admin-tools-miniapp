import { createHash, randomBytes } from 'node:crypto';

/**
 * Transparent-draw fairness (spec §6, "seed commitment").
 *
 * 1. At publish time the server creates a random 32-byte seed, publishes
 *    SHA-256(seed) in the group message and on the public page, and keeps
 *    the seed secret.
 * 2. At the deadline the eligible-participant list is frozen (sorted by
 *    Telegram user id) and SHA-256 of the list is published.
 * 3. Winners are picked with a seeded Fisher–Yates shuffle of that frozen
 *    list; the seed is then revealed.
 * 4. Anyone can recompute the shuffle from the revealed seed + the frozen
 *    list and check the published winners — see `drawWinners` /
 *    `verifyDraw`.
 *
 * The PRNG is a deterministic stream built from the seed: block i is
 * SHA-256(seed || i). It is NOT a CSPRNG for the draw itself — the seed is
 * the secret; the stream only has to be deterministic and unbiased enough
 * for shuffling, which SHA-256 blocks are.
 */

export function generateSeed(): string {
  return randomBytes(32).toString('hex');
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** The commitment published at publish time: SHA-256 of the seed hex. */
export function seedCommitment(seedHex: string): string {
  return sha256Hex(seedHex);
}

/** The frozen-list hash: SHA-256 of the sorted ids joined with ','. */
export function participantListHash(participantIds: number[]): string {
  const sorted = [...participantIds].sort((a, b) => a - b);
  return sha256Hex(sorted.join(','));
}

function prngStream(seedHex: string): () => number {
  let blockIndex = 0;
  let block = Buffer.alloc(0);
  let offset = 0;
  return () => {
    if (offset + 4 > block.length) {
      block = createHash('sha256')
        .update(seedHex, 'utf8')
        .update(String(blockIndex++), 'utf8')
        .digest();
      offset = 0;
    }
    const value = block.readUInt32BE(offset);
    offset += 4;
    // [0, 1)
    return value / 0x1_0000_0000;
  };
}

/**
 * Deterministically shuffle `participantIds` (sorted by id first) with the
 * seed and take the first `winnerCount` as winners, the next
 * `reserveCount` as reserves (priority order).
 */
export function drawWinners(
  participantIds: number[],
  seedHex: string,
  winnerCount: number,
  reserveCount: number,
): { winners: number[]; reserves: number[] } {
  const sorted = [...participantIds].sort((a, b) => a - b);
  const rand = prngStream(seedHex);
  // Fisher–Yates, seeded.
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  }
  const winners = sorted.slice(0, Math.min(winnerCount, sorted.length));
  const reserves = sorted.slice(
    winners.length,
    Math.min(winners.length + reserveCount, sorted.length),
  );
  return { winners, reserves };
}

/** Recompute a published draw and check it matches the published winners. */
export function verifyDraw(
  participantIds: number[],
  seedHex: string,
  winnerCount: number,
  reserveCount: number,
  publishedWinners: number[],
  publishedReserves: number[],
): boolean {
  const { winners, reserves } = drawWinners(
    participantIds,
    seedHex,
    winnerCount,
    reserveCount,
  );
  return (
    winners.length === publishedWinners.length &&
    reserves.length === publishedReserves.length &&
    winners.every((id, i) => id === publishedWinners[i]) &&
    reserves.every((id, i) => id === publishedReserves[i])
  );
}
