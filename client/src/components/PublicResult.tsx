import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api, type PublicResult as PublicResultData } from '../api';
import { errorText, tr } from '../i18n';
import { formatNumber } from '../lib/format';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { CopyButton } from './CopyButton';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface PublicResultProps {
  token: string;
  lang: LanguageCode;
}

export function PublicResult({ token, lang }: PublicResultProps): ReactElement {
  const [data, setData] = useState<PublicResultData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.publicResult(token));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [token, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!data) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const heading =
    data.kind === 'giveaway'
      ? tr(lang, 'public.giveawayResult')
      : data.kind === 'poll'
        ? tr(lang, 'public.pollResult')
        : tr(lang, 'public.eventResult');

  const pollTotal =
    data.kind === 'poll' && data.results
      ? data.results.reduce((sum, r) => sum + r.votes, 0)
      : 0;
  const pollPct = (votes: number, pct?: number): number =>
    pct ?? (pollTotal > 0 ? Math.round((votes / pollTotal) * 100) : 0);

  return (
    <div className="public-result">
      <h1>{heading}</h1>
      <h2>{data.title}</h2>
      <p className="muted">{data.status}</p>

      {data.cancelReason && (
        <p className="notice">
          {tr(lang, 'common.cancelled')}: {data.cancelReason}
        </p>
      )}

      {data.kind === 'giveaway' && (
        <>
          {data.winners && data.winners.length > 0 && (
            <section>
              <h3>{tr(lang, 'common.winners')}</h3>
              <ul className="name-list">
                {data.winners.map((w, i) => (
                  <li key={i}>{w.firstName}</li>
                ))}
              </ul>
            </section>
          )}
          {data.reserves && data.reserves.length > 0 && (
            <section>
              <h3>{tr(lang, 'giveaway.reserves')}</h3>
              <ul className="name-list">
                {data.reserves.map((r, i) => (
                  <li key={i}>{r.firstName}</li>
                ))}
              </ul>
            </section>
          )}
          {(data.commitmentHash || data.listHash || data.revealedSeed) && (
            <section className="hash-section" aria-label={tr(lang, 'giveaway.commitment')}>
              {data.commitmentHash && (
                <>
                  <h3>{tr(lang, 'giveaway.commitmentHash')}</h3>
                  <div className="hash-row">
                    <code className="hash-value">{data.commitmentHash}</code>
                    <CopyButton
                      lang={lang}
                      value={data.commitmentHash}
                      label={tr(lang, 'common.copied')}
                    />
                  </div>
                </>
              )}
              {data.listHash && (
                <>
                  <h3>{tr(lang, 'giveaway.listHash')}</h3>
                  <div className="hash-row">
                    <code className="hash-value">{data.listHash}</code>
                    <CopyButton
                      lang={lang}
                      value={data.listHash}
                      label={tr(lang, 'common.copied')}
                    />
                  </div>
                </>
              )}
              {data.revealedSeed && (
                <>
                  <h3>{tr(lang, 'giveaway.revealedSeed')}</h3>
                  <div className="hash-row">
                    <code className="hash-value">{data.revealedSeed}</code>
                    <CopyButton
                      lang={lang}
                      value={data.revealedSeed}
                      label={tr(lang, 'common.copied')}
                    />
                  </div>
                  <p className="muted">{tr(lang, 'giveaway.verifyNote')}</p>
                </>
              )}
            </section>
          )}
        </>
      )}

      {data.kind === 'poll' && data.results && (
        <section>
          <h3>{tr(lang, 'common.results')}</h3>
          <ul className="poll-results">
            {data.results.map((r, i) => (
              <li key={i} className="poll-result-row">
                <span className="poll-result-label">{r.option}</span>
                <span className="poll-pct">
                  {formatNumber(pollPct(r.votes, r.pct), lang)}%
                </span>
                <span
                  className="poll-bar"
                  style={{ width: `${pollPct(r.votes, r.pct)}%` }}
                  aria-hidden="true"
                />
              </li>
            ))}
          </ul>
          {data.status === 'closed' && data.correctOption !== undefined && data.correctOption !== null && data.results[data.correctOption] && (
            <p className="notice">
              {tr(lang, 'poll.quizClosedAnswer', { answer: data.results[data.correctOption].option })}
            </p>
          )}
          {data.status === 'closed' && data.explanation && (
            <p className="muted">{data.explanation}</p>
          )}
          {data.status === 'closed' && data.leaderboard && data.leaderboard.length > 0 && (
            <>
              <h3>{tr(lang, 'poll.leaderboard')}</h3>
              <ol className="name-list">
                {data.leaderboard.map((entry, i) => (
                  <li key={i}>
                    {entry.firstName} — {tr(lang, 'poll.points', { points: entry.points })}
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      )}

      {data.kind === 'event' && data.attendees && (
        <section>
          <h3>{tr(lang, 'rsvp.attendees')}</h3>
          <ul className="name-list">
            {data.attendees.map((a, i) => (
              <li key={i}>
                {a.firstName}
                <span className="muted"> — {a.status}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.branding && (
        <footer className="public-branding">
          <p className="muted">{tr(lang, 'public.poweredBy')}</p>
        </footer>
      )}
    </div>
  );
}
