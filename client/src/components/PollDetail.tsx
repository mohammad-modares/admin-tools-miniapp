import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDeadline, formatNumber } from '../lib/format';
import { hapticNotification } from '../lib/telegram';
import { useIsAdmin } from '../lib/useIsAdmin';
import { QUIZ_SCORING_WINDOW_MS } from '../../../src/shared/scoring.js';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { PollDetail as PollDetailData } from '../../../src/shared/types.js';
import { CopyButton } from './CopyButton';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface PollDetailProps {
  id: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
}

export function PollDetail({ id, lang, timezone, onBack }: PollDetailProps): ReactElement {
  const [detail, setDetail] = useState<PollDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [voted, setVoted] = useState(false);
  /** Quiz speed is measured from the moment the poll renders to submit. */
  const renderedAtRef = useRef<number>(performance.now());
  const isAdmin = useIsAdmin(detail?.poll.groupId ?? null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.poll(id);
      setDetail(res);
      setSelected(res.myVote?.choices ?? []);
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const vote = useCallback(async () => {
    if (!detail) return;
    const { poll } = detail;
    if (selected.length === 0) {
      setActionError(tr(lang, 'errors.invalidInput'));
      return;
    }
    if (poll.kind === 'multiple' && selected.length > poll.maxChoices) {
      setActionError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setActionError(null);
    setBusy(true);
    // Clamped to the scoring window (0–30 000 ms) like the server does.
    const answerMs = Math.max(
      0,
      Math.min(
        Math.round(performance.now() - renderedAtRef.current),
        QUIZ_SCORING_WINDOW_MS,
      ),
    );
    try {
      const res = await api.votePoll(id, selected, answerMs);
      setDetail(res);
      setVoted(true);
      hapticNotification('success');
    } catch (err) {
      setActionError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [detail, id, lang, selected]);

  const exportCsv = useCallback(async () => {
    setActionError(null);
    try {
      await api.pollCsv(id);
    } catch (err) {
      setActionError(errorText(err, lang));
    }
  }, [id, lang]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!detail) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const { poll, counts, totalVotes, myVote, leaderboard } = detail;
  const closed = poll.closed;
  const isQuiz = poll.kind === 'quiz';
  // The correct option is NEVER returned before close; after close the
  // server includes it and we may show it.
  const correctOption = closed ? poll.correctOption : null;
  const myChoice = myVote?.choices[0];
  const iAnsweredCorrectly =
    closed && isQuiz && myChoice !== undefined && correctOption !== null && myChoice === correctOption;

  const toggleChoice = (index: number): void => {
    if (poll.kind === 'single' || isQuiz) {
      setSelected([index]);
      return;
    }
    setSelected((prev) => {
      if (prev.includes(index)) return prev.filter((c) => c !== index);
      if (prev.length >= poll.maxChoices) return prev;
      return [...prev, index];
    });
  };

  const pct = (index: number): number =>
    totalVotes > 0 ? Math.round(((counts[index] ?? 0) / totalVotes) * 100) : 0;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{poll.question}</h1>
      <p className="muted">
        {closed ? tr(lang, 'common.closed') : tr(lang, 'common.active')}
        {' · '}
        {tr(lang, 'poll.deadline')} {formatDeadline(poll.deadlineAt, lang, timezone)}
      </p>
      <p className="muted">{tr(lang, 'poll.totalVotes', { count: formatNumber(totalVotes, lang) })}</p>
      {poll.anonymous && <p className="muted">{tr(lang, 'poll.anonymousHint')}</p>}

      {!closed && (
        <div className="poll-options" role="group" aria-label={poll.question}>
          {poll.options.map((option, i) => (
            <label key={i} className="poll-option">
              <input
                type={poll.kind === 'multiple' ? 'checkbox' : 'radio'}
                name={`poll-${poll.id}`}
                checked={selected.includes(i)}
                onChange={() => toggleChoice(i)}
              />
              <span>{option}</span>
              <span className="poll-pct">{formatNumber(pct(i), lang)}%</span>
              <span
                className="poll-bar"
                style={{ width: `${pct(i)}%` }}
                aria-hidden="true"
              />
            </label>
          ))}
        </div>
      )}

      {closed && (
        <div className="poll-results">
          {poll.options.map((option, i) => (
            <div key={i} className="poll-result-row">
              <span className="poll-result-label">
                {option}
                {correctOption === i ? ` ✓ ${tr(lang, 'poll.correct')}` : ''}
              </span>
              <span className="poll-pct">{formatNumber(pct(i), lang)}%</span>
              <span
                className="poll-bar"
                style={{ width: `${pct(i)}%` }}
                aria-hidden="true"
              />
            </div>
          ))}
        </div>
      )}

      {!closed && (
        <button
          type="button"
          className="btn-primary"
          disabled={busy || selected.length === 0}
          onClick={() => void vote()}
        >
          {myVote ? tr(lang, 'poll.changeVote') : tr(lang, 'poll.vote')}
        </button>
      )}
      {(voted || myVote) && !closed && (
        <p className="success-line">✓ {tr(lang, 'poll.voted')}</p>
      )}

      {closed && isQuiz && correctOption !== null && (
        <p className="notice">
          {tr(lang, 'poll.quizClosedAnswer', {
            answer: poll.options[correctOption] ?? '',
          })}
        </p>
      )}
      {closed && isQuiz && myVote && (
        <p className={iAnsweredCorrectly ? 'success-line' : 'field-error'}>
          {iAnsweredCorrectly ? tr(lang, 'poll.correct') : tr(lang, 'poll.wrong')}
        </p>
      )}
      {closed && isQuiz && poll.explanation && (
        <p className="muted">{poll.explanation}</p>
      )}

      {closed && leaderboard && leaderboard.length > 0 && (
        <section>
          <h2>{tr(lang, 'poll.leaderboard')}</h2>
          <ol className="name-list leaderboard-list">
            {leaderboard.map((row) => (
              <li key={row.userId}>
                {row.firstName} — {tr(lang, 'poll.points', { points: formatNumber(row.points, lang) })}
              </li>
            ))}
          </ol>
        </section>
      )}

      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}

      {isAdmin && (
        <button type="button" className="btn-secondary" onClick={() => void exportCsv()}>
          {tr(lang, 'poll.exportCsv')}
        </button>
      )}

      <CopyButton
        lang={lang}
        value={`${window.location.origin}/r/${poll.publicToken}`}
        label={tr(lang, 'common.shareLink')}
      />
    </div>
  );
}
