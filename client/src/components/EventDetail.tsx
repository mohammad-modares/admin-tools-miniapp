import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDeadline, formatNumber } from '../lib/format';
import { hapticNotification } from '../lib/telegram';
import { useIsAdmin } from '../lib/useIsAdmin';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type {
  EventDetail as EventDetailData,
  RsvpChoice,
} from '../../../src/shared/types.js';
import { CopyButton } from './CopyButton';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface EventDetailProps {
  id: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
}

const RSVP_BUTTONS: RsvpChoice[] = ['coming', 'maybe', 'not_coming'];

function rsvpLabel(status: RsvpChoice, lang: LanguageCode): string {
  if (status === 'coming') return tr(lang, 'rsvp.coming');
  if (status === 'maybe') return tr(lang, 'rsvp.maybe');
  if (status === 'not_coming') return tr(lang, 'rsvp.notComing');
  return tr(lang, 'rsvp.waitlist');
}

export function EventDetail({ id, lang, timezone, onBack }: EventDetailProps): ReactElement {
  const [detail, setDetail] = useState<EventDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [waitlistNote, setWaitlistNote] = useState(false);
  const isAdmin = useIsAdmin(detail?.event.groupId ?? null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api.event(id));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const rsvp = useCallback(
    async (status: RsvpChoice) => {
      setActionError(null);
      setWaitlistNote(false);
      setBusy(true);
      try {
        const res = await api.rsvpEvent(id, status);
        setDetail(res);
        if (res.waitlisted) setWaitlistNote(true);
        hapticNotification('success');
      } catch (err) {
        setActionError(errorText(err, lang));
        hapticNotification('error');
      } finally {
        setBusy(false);
      }
    },
    [id, lang],
  );

  const cancel = useCallback(async () => {
    setActionError(null);
    setBusy(true);
    try {
      const row = await api.cancelEvent(id);
      setDetail((prev) => (prev ? { ...prev, event: row } : prev));
      hapticNotification('success');
    } catch (err) {
      setActionError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [id, lang]);

  const exportCsv = useCallback(async () => {
    setActionError(null);
    try {
      await api.eventCsv(id);
    } catch (err) {
      setActionError(errorText(err, lang));
    }
  }, [id, lang]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!detail) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const { event, counts, myRsvp, attendees } = detail;
  const started = new Date(event.startsAt).getTime() <= Date.now();
  const coming = attendees.filter((a) => a.status === 'coming');
  const maybe = attendees.filter((a) => a.status === 'maybe');
  const waitlisted = attendees.filter((a) => a.status === 'waitlist');

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{event.title}</h1>
      {event.description && <p className="tool-description">{event.description}</p>}
      <p className="muted">{formatDeadline(event.startsAt, lang, timezone)}</p>
      {event.location && <p className="muted">{event.location}</p>}
      {event.link && (
        <p>
          <a href={event.link} target="_blank" rel="noreferrer">
            {event.link}
          </a>
        </p>
      )}
      {event.cancelled && (
        <p className="notice">{tr(lang, 'rsvp.eventCancelled')}</p>
      )}

      <dl className="detail-meta">
        <div>
          <dt>{tr(lang, 'rsvp.coming')}</dt>
          <dd>{formatNumber(counts.coming, lang)}</dd>
        </div>
        <div>
          <dt>{tr(lang, 'rsvp.maybe')}</dt>
          <dd>{formatNumber(counts.maybe, lang)}</dd>
        </div>
        <div>
          <dt>{tr(lang, 'rsvp.waitlist')}</dt>
          <dd>{formatNumber(counts.waitlist, lang)}</dd>
        </div>
      </dl>

      {!event.cancelled && !started && (
        <div className="rsvp-buttons" role="group" aria-label={event.title}>
          {RSVP_BUTTONS.map((status) => (
            <button
              key={status}
              type="button"
              className={
                myRsvp?.status === status ? 'btn-primary' : 'btn-secondary'
              }
              disabled={busy}
              onClick={() => void rsvp(status)}
            >
              {rsvpLabel(status, lang)}
            </button>
          ))}
        </div>
      )}

      {myRsvp?.status === 'waitlist' && myRsvp.waitlistPosition > 0 && (
        <p className="notice">
          {tr(lang, 'rsvp.waitlistPosition', { n: formatNumber(myRsvp.waitlistPosition, lang) })}
        </p>
      )}
      {waitlistNote && (
        <p className="notice">{tr(lang, 'rsvp.eventFull')}</p>
      )}
      {myRsvp?.status === 'coming' && (
        <p className="muted">{tr(lang, 'rsvp.remindersNote')}</p>
      )}

      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}

      <section>
        <h2>{tr(lang, 'rsvp.attendees')}</h2>
        {coming.length > 0 && (
          <>
            <h3>{tr(lang, 'rsvp.coming')}</h3>
            <ul className="name-list">
              {coming.map((a) => (
                <li key={a.userId}>{a.firstName}</li>
              ))}
            </ul>
          </>
        )}
        {maybe.length > 0 && (
          <>
            <h3>{tr(lang, 'rsvp.maybe')}</h3>
            <ul className="name-list">
              {maybe.map((a) => (
                <li key={a.userId}>{a.firstName}</li>
              ))}
            </ul>
          </>
        )}
        {waitlisted.length > 0 && (
          <>
            <h3>{tr(lang, 'rsvp.waitlist')}</h3>
            <ul className="name-list">
              {waitlisted.map((a) => (
                <li key={a.userId}>{a.firstName}</li>
              ))}
            </ul>
          </>
        )}
      </section>

      {isAdmin && !event.cancelled && (
        <section className="admin-actions">
          <button type="button" className="btn-secondary" onClick={() => void exportCsv()}>
            {tr(lang, 'rsvp.exportCsv')}
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={() => void cancel()}
          >
            {tr(lang, 'rsvp.cancelEvent')}
          </button>
        </section>
      )}

      <CopyButton
        lang={lang}
        value={`${window.location.origin}/r/${event.publicToken}`}
        label={tr(lang, 'common.shareLink')}
      />
    </div>
  );
}
