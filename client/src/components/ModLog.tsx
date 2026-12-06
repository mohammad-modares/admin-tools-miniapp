/**
 * Moderation log (tool 1, read-only): the admin's view of what the bot
 * did — deletes, warns, mutes, bans, kicks and lockdown changes.
 *
 * Entries carry numeric user ids only (no display names in the API
 * payload), so actor/target render as "User {id}"; this is an
 * admin-only view, never a public page.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDateTime, formatNumber } from '../lib/format';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { ModLogRow } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface ModLogProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
}

export function ModLog({ groupId, lang, timezone, onBack }: ModLogProps): ReactElement {
  const [entries, setEntries] = useState<ModLogRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getModLog(groupId);
      setEntries(res.entries);
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!entries) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.modlog.title')}</h1>

      {entries.length === 0 ? (
        <p className="muted">{tr(lang, 'ui.modlog.empty')}</p>
      ) : (
        <ul className="tool-list">
          {entries.map((entry) => (
            <li key={entry.id} className="tool-card">
              <div className="tool-card-main">
                <span className="tool-kind">{entry.action}</span>
                <span className="tool-title">{entry.detail || entry.action}</span>
                <span className="tool-status muted">
                  {tr(lang, 'ui.modlog.user', {
                    id: formatNumber(entry.actorUserId, lang),
                  })}
                  {entry.targetUserId !== null
                    ? ` → ${tr(lang, 'ui.modlog.user', {
                        id: formatNumber(entry.targetUserId, lang),
                      })}`
                    : ` · ${tr(lang, 'ui.modlog.noTarget')}`}
                </span>
                <span className="tool-status muted">
                  {formatDateTime(entry.createdAt, lang, timezone)}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
