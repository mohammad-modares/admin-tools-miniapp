/**
 * Scheduled announcements (Pro): list the group's scheduled posts and
 * create new ones (text 1–4000 chars, send time in the future and at
 * most 30 days ahead, optional pin). Cancelling is a two-tap confirm,
 * like the dashboard's delete button.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDeadline, isoToLocalInput, localInputToIso } from '../lib/format';
import {
  SCHEDULED_LIMITS,
  validateScheduledPost,
} from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { TranslationKey } from '../../../src/shared/i18n/index.js';
import type { ScheduledPostRow } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { ProGateNotice, isProRequired } from './ProGateNotice';
import { Spinner } from './Spinner';

interface ScheduledPostsProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
  onUpgrade?: () => void;
}

function defaultSendAt(): string {
  return isoToLocalInput(new Date(Date.now() + 86_400_000).toISOString());
}

function statusKey(status: ScheduledPostRow['status']): TranslationKey {
  if (status === 'sent') return 'ui.scheduled.statusSent';
  if (status === 'cancelled') return 'ui.scheduled.statusCancelled';
  return 'ui.scheduled.statusPending';
}

export function ScheduledPosts({
  groupId,
  lang,
  timezone,
  onBack,
  onUpgrade,
}: ScheduledPostsProps): ReactElement {
  const [posts, setPosts] = useState<ScheduledPostRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [proGated, setProGated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sendAt, setSendAt] = useState(defaultSendAt);
  const [pin, setPin] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setProGated(false);
    try {
      const res = await api.listScheduledPosts(groupId);
      setPosts(res.posts);
    } catch (err) {
      if (isProRequired(err)) {
        setProGated(true);
      } else {
        setError(errorText(err, lang));
      }
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = useCallback(async () => {
    if (validateScheduledPost({ text, sendAt: localInputToIso(sendAt) })) {
      setFormError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setFormError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.createScheduledPost(groupId, {
        text: text.trim(),
        sendAt: localInputToIso(sendAt),
        pin,
      });
      setNotice(tr(lang, 'ui.scheduled.created'));
      setText('');
      setSendAt(defaultSendAt());
      setPin(false);
      await load();
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [text, sendAt, pin, groupId, lang, load]);

  const cancelPost = useCallback(
    async (postId: number) => {
      setFormError(null);
      setNotice(null);
      setBusy(true);
      try {
        await api.deleteScheduledPost(groupId, postId);
        setNotice(tr(lang, 'ui.scheduled.cancelled'));
        setConfirmCancelId(null);
        await load();
      } catch (err) {
        setFormError(errorText(err, lang));
      } finally {
        setBusy(false);
      }
    },
    [groupId, lang, load],
  );

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void submit();
  };

  if (loading) return <Spinner lang={lang} />;
  if (proGated) {
    return (
      <div className="tool-detail">
        <button type="button" className="btn-back" onClick={onBack}>
          {tr(lang, 'common.back')}
        </button>
        <h1>{tr(lang, 'ui.scheduled.title')}</h1>
        <ProGateNotice lang={lang} onUpgrade={onUpgrade} />
      </div>
    );
  }
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.scheduled.title')}</h1>

      <section>
        <h2>{tr(lang, 'ui.scheduled.createTitle')}</h2>
        <form className="tool-form" onSubmit={onSubmit}>
          <label className="field">
            <span>{tr(lang, 'ui.scheduled.text')}</span>
            <textarea
              value={text}
              maxLength={SCHEDULED_LIMITS.textMax}
              placeholder={tr(lang, 'ui.scheduled.textPlaceholder')}
              onChange={(e) => setText(e.target.value)}
              rows={3}
              required
            />
          </label>

          <label className="field">
            <span>{tr(lang, 'ui.scheduled.sendAt')}</span>
            <input
              type="datetime-local"
              value={sendAt}
              onChange={(e) => setSendAt(e.target.value)}
              required
            />
          </label>

          <label className="field-check">
            <input
              type="checkbox"
              checked={pin}
              onChange={(e) => setPin(e.target.checked)}
            />
            <span>{tr(lang, 'ui.scheduled.pin')}</span>
          </label>

          {formError && (
            <p className="field-error" role="alert">
              {formError}
            </p>
          )}
          {notice && (
            <p className="success-line" role="status">
              {notice}
            </p>
          )}

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={busy}>
              {tr(lang, 'common.create')}
            </button>
          </div>
        </form>
      </section>

      <section>
        <h2>{tr(lang, 'ui.scheduled.title')}</h2>
        {posts.length === 0 ? (
          <p className="muted">{tr(lang, 'ui.scheduled.noPosts')}</p>
        ) : (
          <ul className="tool-list">
            {posts.map((post) => (
              <li key={post.id} className="tool-card">
                <span className="tool-kind">{tr(lang, statusKey(post.status))}</span>
                <span className="scheduled-text">{post.text}</span>
                <span className="tool-status muted">
                  {tr(lang, 'ui.scheduled.scheduledFor', {
                    date: formatDeadline(post.sendAt, lang, timezone),
                  })}
                </span>
                {post.status === 'pending' && (
                  <>
                    {confirmCancelId === post.id && (
                      <p className="muted">{tr(lang, 'ui.scheduled.confirmCancel')}</p>
                    )}
                    <div className="form-actions">
                      <button
                        type="button"
                        className="btn-danger"
                        disabled={busy}
                        onClick={() => {
                          if (confirmCancelId === post.id) void cancelPost(post.id);
                          else setConfirmCancelId(post.id);
                        }}
                      >
                        {confirmCancelId === post.id
                          ? tr(lang, 'common.confirm')
                          : tr(lang, 'common.cancel')}
                      </button>
                      {confirmCancelId === post.id && (
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => setConfirmCancelId(null)}
                        >
                          {tr(lang, 'common.back')}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
