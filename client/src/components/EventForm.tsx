import { useCallback, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { isoToLocalInput, localInputToIso } from '../lib/format';
import { useMainButton } from '../lib/useMainButton';
import { validateEvent, type EventFormValues } from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { EventRow } from '../../../src/shared/types.js';

interface EventFormProps {
  groupId: number;
  lang: LanguageCode;
  onCreated: (event: EventRow & { published?: boolean }) => void;
  onCancel: () => void;
}

function defaultStart(): string {
  return isoToLocalInput(new Date(Date.now() + 86_400_000).toISOString());
}

export function EventForm({
  groupId,
  lang,
  onCreated,
  onCancel,
}: EventFormProps): ReactElement {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [startsAt, setStartsAt] = useState(defaultStart);
  const [location, setLocation] = useState('');
  const [link, setLink] = useState('');
  const [capacity, setCapacity] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = useCallback(async () => {
    const values: EventFormValues = {
      title,
      description,
      startsAt: localInputToIso(startsAt),
      location,
      link,
      capacity,
    };
    if (validateEvent(values)) {
      setFormError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const row = await api.createEvent(groupId, {
        title: title.trim(),
        description: description.trim() || undefined,
        startsAt: localInputToIso(startsAt),
        location: location.trim() || undefined,
        link: link.trim() || undefined,
        capacity,
      });
      onCreated(row);
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [title, description, startsAt, location, link, capacity, groupId, lang, onCreated]);

  useMainButton(tr(lang, 'common.create'), () => void submit(), !busy);

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void submit();
  };

  return (
    <form className="tool-form" onSubmit={onSubmit}>
      <h1>{tr(lang, 'rsvp.createTitle')}</h1>

      <label className="field">
        <span>{tr(lang, 'rsvp.eventTitle')}</span>
        <input
          type="text"
          value={title}
          maxLength={128}
          placeholder={tr(lang, 'rsvp.titlePlaceholder')}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'giveaway.description')}</span>
        <textarea
          value={description}
          maxLength={512}
          placeholder={tr(lang, 'giveaway.descriptionPlaceholder')}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'rsvp.date')}</span>
        <input
          type="datetime-local"
          value={startsAt}
          onChange={(e) => setStartsAt(e.target.value)}
          required
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'rsvp.location')}</span>
        <input
          type="text"
          value={location}
          placeholder={tr(lang, 'rsvp.locationPlaceholder')}
          onChange={(e) => setLocation(e.target.value)}
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'rsvp.link')}</span>
        <input
          type="url"
          value={link}
          onChange={(e) => setLink(e.target.value)}
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'rsvp.capacity')}</span>
        <input
          type="number"
          min={0}
          value={capacity}
          onChange={(e) => setCapacity(Number(e.target.value))}
        />
        <span className="field-hint">{tr(lang, 'rsvp.capacityHint')}</span>
      </label>

      <p className="field-hint">{tr(lang, 'rsvp.remindersNote')}</p>

      {formError && (
        <p className="field-error" role="alert">
          {formError}
        </p>
      )}

      <div className="form-actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {tr(lang, 'common.create')}
        </button>
        <button type="button" className="btn-secondary" onClick={onCancel}>
          {tr(lang, 'common.cancel')}
        </button>
      </div>
    </form>
  );
}
