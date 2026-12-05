/**
 * Whether the current user is an admin of a group.
 *
 * The detail endpoints do not carry the caller's role, so this asks the
 * dashboard (which verifies admin status live via `getChatMember`). A
 * 403 simply means "not an admin" — admin-only buttons stay hidden.
 * The check is best-effort: the server re-validates every admin action.
 */
import { useEffect, useState } from 'react';
import { api } from '../api';

export function useIsAdmin(groupId: number | null): boolean {
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (groupId === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const dash = await api.dashboard(groupId);
        if (!cancelled) setIsAdmin(dash.group.isAdmin);
      } catch {
        /* Not an admin (or no access) — admin buttons stay hidden. */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [groupId]);
  return isAdmin;
}
