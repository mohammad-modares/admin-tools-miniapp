/**
 * Analytics (Pro): messages per day, most active members, busiest hours
 * and inactive members for the last 7 or 30 days.
 *
 * Plain divs/tables/bars only — no chart library. Busy hours arrive as
 * UTC hours from the API and are rendered in the group's timezone (the
 * `timezone` prop comes from the dashboard; UTC when unknown).
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDate, formatDateTime, formatNumber } from '../lib/format';
import { languageDef, type LanguageCode } from '../../../src/shared/languages.js';
import type { AnalyticsResponse } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { ProGateNotice, isProRequired } from './ProGateNotice';
import { Spinner } from './Spinner';

interface AnalyticsProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
  onUpgrade?: () => void;
}

/** Render a UTC hour of day as a local hour label in the group's timezone. */
function hourLabel(hour: number, lang: LanguageCode, timeZone?: string): string {
  const d = new Date(Date.UTC(2026, 0, 1, hour, 0, 0));
  return new Intl.DateTimeFormat(languageDef(lang).bcp47, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timeZone ?? 'UTC',
  }).format(d);
}

export function Analytics({
  groupId,
  lang,
  timezone,
  onBack,
  onUpgrade,
}: AnalyticsProps): ReactElement {
  const [days, setDays] = useState<7 | 30>(7);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [proGated, setProGated] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setProGated(false);
    try {
      setData(await api.getAnalytics(groupId, days));
    } catch (err) {
      if (isProRequired(err)) {
        setProGated(true);
      } else {
        setError(errorText(err, lang));
      }
    } finally {
      setLoading(false);
    }
  }, [groupId, days, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner lang={lang} />;
  if (proGated) {
    return (
      <div className="tool-detail">
        <button type="button" className="btn-back" onClick={onBack}>
          {tr(lang, 'common.back')}
        </button>
        <h1>{tr(lang, 'ui.analytics.title')}</h1>
        <ProGateNotice lang={lang} onUpgrade={onUpgrade} />
      </div>
    );
  }
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!data) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const totalMessages = data.messagesPerDay.reduce((sum, d) => sum + d.count, 0);
  const maxBusy = Math.max(0, ...data.busyHours.map((h) => h.count));

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.analytics.title')}</h1>

      <div className="days-toggle" role="group" aria-label={tr(lang, 'ui.analytics.title')}>
        <button
          type="button"
          className={days === 7 ? 'btn-primary' : 'btn-secondary'}
          aria-pressed={days === 7}
          onClick={() => setDays(7)}
        >
          {tr(lang, 'ui.analytics.days7')}
        </button>
        <button
          type="button"
          className={days === 30 ? 'btn-primary' : 'btn-secondary'}
          aria-pressed={days === 30}
          onClick={() => setDays(30)}
        >
          {tr(lang, 'ui.analytics.days30')}
        </button>
      </div>

      <p className="muted">
        {tr(lang, 'ui.analytics.totalMessages', { count: formatNumber(totalMessages, lang) })}
      </p>
      <dl className="detail-meta">
        <div>
          <dt>{tr(lang, 'ui.analytics.membersJoined')}</dt>
          <dd>{formatNumber(data.membersJoined, lang)}</dd>
        </div>
      </dl>

      <section>
        <h2>{tr(lang, 'ui.analytics.messagesPerDay')}</h2>
        {data.messagesPerDay.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.analytics.noMessages')}</p>
        ) : (
          <dl className="detail-meta">
            {data.messagesPerDay.map((d) => (
              <div key={d.day}>
                <dt>{formatDate(d.day, lang, timezone)}</dt>
                <dd>{formatNumber(d.count, lang)}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section>
        <h2>{tr(lang, 'ui.analytics.topMembers')}</h2>
        {data.topMembers.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.analytics.noTopMembers')}</p>
        ) : (
          <ol className="leaderboard-list">
            {data.topMembers.map((m) => (
              <li key={m.userId}>
                <span className="leader-row">
                  <span>{m.firstName}</span>
                  <strong>{formatNumber(m.count, lang)}</strong>
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section>
        <h2>{tr(lang, 'ui.analytics.busyHours')}</h2>
        <p className="muted">{tr(lang, 'ui.analytics.hoursNote')}</p>
        {data.busyHours.length === 0 || maxBusy === 0 ? (
          <p className="muted">{tr(lang, 'ui.analytics.noMessages')}</p>
        ) : (
          <div className="poll-results">
            {data.busyHours.map((h) => (
              <div key={h.hour} className="poll-result-row">
                <span
                  className="poll-bar"
                  style={{ width: `${Math.round((h.count / maxBusy) * 100)}%` }}
                />
                <span className="poll-result-label">
                  {hourLabel(h.hour, lang, timezone)}
                </span>
                <span className="poll-pct">{formatNumber(h.count, lang)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2>{tr(lang, 'ui.analytics.inactiveMembers')}</h2>
        {data.inactive.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.analytics.noInactive')}</p>
        ) : (
          <ul className="name-list">
            {data.inactive.map((m) => (
              <li key={m.userId}>
                <span className="leader-row">
                  <span>{m.firstName}</span>
                  <span className="muted">
                    {tr(lang, 'ui.analytics.lastActive', {
                      date: formatDateTime(m.lastActiveAt, lang, timezone),
                    })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
