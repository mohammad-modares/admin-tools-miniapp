import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { MyGroupsResponse } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface GroupPickerProps {
  lang: LanguageCode;
  /** Open the dashboard for the chosen group. */
  onSelect: (groupId: number) => void;
}

/**
 * Shown when the Mini App opens with no group (menu button, /start in
 * private chat): the groups where the opener is an admin and the bot is
 * still a member. Titles + plan only — no numeric ids in the UI.
 */
export function GroupPicker({ lang, onSelect }: GroupPickerProps): ReactElement {
  const [data, setData] = useState<MyGroupsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.myGroups());
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [lang]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner lang={lang} />;
  if (error) {
    return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  }

  const groups = data?.groups ?? [];
  return (
    <div className="group-picker">
      <h2>{tr(lang, 'groups.title')}</h2>
      {groups.length === 0 ? (
        <p className="muted">{tr(lang, 'groups.empty')}</p>
      ) : (
        <>
          <ul className="tool-list">
            {groups.map((group) => (
              <li key={group.id} className="tool-card">
                <button
                  type="button"
                  className="tool-card-main"
                  onClick={() => onSelect(group.id)}
                >
                  <span className="tool-title">{group.title}</span>
                  <span className="tool-status muted">
                    {group.plan === 'pro' ? tr(lang, 'common.pro') : tr(lang, 'common.free')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted">{tr(lang, 'groups.adminOnly')}</p>
        </>
      )}
    </div>
  );
}
