/**
 * Pending new-member verifications.
 *
 * When `verifyNewMembers` is on, the bot restricts a joiner until they
 * open the Mini App and tap verify (POST /api/group/:id/verify). The
 * restriction itself lives in Telegram; this module only remembers WHO
 * is restricted for verification, so the verify endpoint can tell a
 * genuinely restricted member ("verified: true", lift it) from someone
 * who was never restricted ("verified: false", no-op).
 *
 * Single process only: the set lives in memory and is lost on restart.
 * A member restricted before a restart can no longer verify through
 * the endpoint (it answers verified:false) — an admin can unrestrict
 * them manually in Telegram, or re-enable verification and have them
 * rejoin. This is the smallest workable tracking; a durable table
 * would be the next step if restarts become a real problem.
 */
const pending = new Set<string>();

function key(groupId: number, userId: number): string {
  return `${groupId}:${userId}`;
}

export function addPendingVerification(groupId: number, userId: number): void {
  pending.add(key(groupId, userId));
}

export function hasPendingVerification(groupId: number, userId: number): boolean {
  return pending.has(key(groupId, userId));
}

export function removePendingVerification(groupId: number, userId: number): void {
  pending.delete(key(groupId, userId));
}

/** Test helper — clears the whole set. */
export function clearPendingVerifications(): void {
  pending.clear();
}
