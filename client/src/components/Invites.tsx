/**
 * Invite & referral tracking: the leaderboard is free; ending the
 * invite contest (top 3 inviters, Pro) is a two-tap confirm and shows
 * the winners once the server ends it.
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDateTime, formatNumber } from '../lib/format';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { InviteLeaderboardResponse } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { ProGateNotice, isProRequired } from './ProGateNotice';
import { Spinner } from './Spinner';

interface InvitesProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
  onUpgrade?: () => void;
}

interface Winner {
  userId: number;
  firstName: string;
  count: number;
}

export function Invites({
  groupId,
  lang,
  timezone,
  onBack,
  onUpgrade,
}: InvitesProps): ReactElement {
  const [data, setData] = useState<InviteLeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [winners, setWinners] = useState<Winner[] | null>(null);
  const [contestEnded, setContestEnded] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);
  const [endProGated, setEndProGated] = useState(false);
  const [endBusy, setEndBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.getInvites(groupId));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const endContest = useCallback(async () => {
    setEndError(null);
    setEndProGated(false);
    setEndBusy(true);
    try {
      const res = await api.endInviteContest(groupId);
      setWinners(res.winners);
      setContestEnded(true);
      setConfirmEnd(false);
      await load();
    } catch (err) {
      if (isProRequired(err)) {
        setEndProGated(true);
      } else {
        setEndError(errorText(err, lang));
      }
    } finally {
      setEndBusy(false);
    }
  }, [groupId, lang, load]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!data) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const contest = data.contest;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.invites.title')}</h1>

      <section>
        <h2>{tr(lang, 'ui.invites.leaderboardTitle')}</h2>
        {data.leaders.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.invites.noLeaders')}</p>
        ) : (
          <table className="leader-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">{tr(lang, 'ui.invites.member')}</th>
                <th scope="col">{tr(lang, 'ui.invites.invites')}</th>
              </tr>
            </thead>
            <tbody>
              {data.leaders.map((leader, i) => (
                <tr key={leader.userId}>
                  <td>{formatNumber(i + 1, lang)}</td>
                  <td>{leader.firstName}</td>
                  <td>{formatNumber(leader.count, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <h2>{tr(lang, 'ui.invites.contestTitle')}</h2>
        {contest?.enabled ? (
          <>
            <p className="notice">{tr(lang, 'ui.invites.contestRunning')}</p>
            {contest.endsAt && (
              <p className="muted">
                {tr(lang, 'ui.invites.contestEnds', {
                  date: formatDateTime(contest.endsAt, lang, timezone),
                })}
              </p>
            )}
            {confirmEnd && (
              <p className="muted">{tr(lang, 'ui.invites.confirmEnd')}</p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn-danger"
                disabled={endBusy}
                onClick={() => {
                  if (confirmEnd) void endContest();
                  else setConfirmEnd(true);
                }}
              >
                {confirmEnd ? tr(lang, 'common.confirm') : tr(lang, 'ui.invites.endContest')}
              </button>
              {confirmEnd && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setConfirmEnd(false)}
                >
                  {tr(lang, 'common.back')}
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="muted">{tr(lang, 'ui.invites.contestDisabled')}</p>
        )}
        {endProGated && <ProGateNotice lang={lang} onUpgrade={onUpgrade} />}
        {endError && (
          <p className="field-error" role="alert">
            {endError}
          </p>
        )}
      </section>

      {contestEnded && (
        <section>
          <h2>{tr(lang, 'ui.invites.winnersTitle')}</h2>
          <p className="success-line" role="status">
            {tr(lang, 'ui.invites.ended')}
          </p>
          {winners !== null && winners.length === 0 ? (
            <p className="muted">{tr(lang, 'ui.invites.noWinners')}</p>
          ) : (
            winners !== null && (
              <ol className="leaderboard-list">
                {winners.map((w) => (
                  <li key={w.userId}>
                    <span className="leader-row">
                      <span>{w.firstName}</span>
                      <strong>{formatNumber(w.count, lang)}</strong>
                    </span>
                  </li>
                ))}
              </ol>
            )
          )}
        </section>
      )}
    </div>
  );
}
