import { useCallback, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { isoToLocalInput, localInputToIso, formatNumber } from '../lib/format';
import { useMainButton } from '../lib/useMainButton';
import {
  POLL_LIMITS,
  validatePoll,
  type PollFormValues,
} from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { PollKind, PollRow } from '../../../src/shared/types.js';

interface PollFormProps {
  groupId: number;
  lang: LanguageCode;
  onCreated: (poll: PollRow & { published?: boolean }) => void;
  onCancel: () => void;
}

function defaultDeadline(): string {
  return isoToLocalInput(new Date(Date.now() + 86_400_000).toISOString());
}

export function PollForm({
  groupId,
  lang,
  onCreated,
  onCancel,
}: PollFormProps): ReactElement {
  const [kind, setKind] = useState<PollKind>('single');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [maxChoices, setMaxChoices] = useState(2);
  const [correctOption, setCorrectOption] = useState<number | null>(null);
  const [explanation, setExplanation] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setOption = (index: number, value: string): void => {
    setOptions((prev) => prev.map((o, i) => (i === index ? value : o)));
  };

  const addOption = (): void => {
    if (options.length < POLL_LIMITS.optionsMax) {
      setOptions((prev) => [...prev, '']);
    }
  };

  const removeOption = (index: number): void => {
    if (options.length <= POLL_LIMITS.optionsMin) return;
    setOptions((prev) => prev.filter((_, i) => i !== index));
    setCorrectOption((prev) =>
      prev === null ? null : prev === index ? null : prev > index ? prev - 1 : prev,
    );
    setMaxChoices((prev) => Math.min(prev, options.length - 1));
  };

  const submit = useCallback(async () => {
    const values: PollFormValues = {
      kind,
      question,
      options,
      maxChoices,
      correctOption,
      explanation,
      anonymous,
      deadlineAt: localInputToIso(deadline),
    };
    if (validatePoll(values)) {
      setFormError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const row = await api.createPoll(groupId, {
        kind,
        question: question.trim(),
        options: options.map((o) => o.trim()),
        ...(kind === 'multiple' ? { maxChoices } : {}),
        ...(kind === 'quiz' && correctOption !== null ? { correctOption } : {}),
        ...(kind === 'quiz' && explanation.trim()
          ? { explanation: explanation.trim() }
          : {}),
        anonymous,
        deadlineAt: localInputToIso(deadline),
      });
      onCreated(row);
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [
    kind,
    question,
    options,
    maxChoices,
    correctOption,
    explanation,
    anonymous,
    deadline,
    groupId,
    lang,
    onCreated,
  ]);

  useMainButton(tr(lang, 'common.create'), () => void submit(), !busy);

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void submit();
  };

  return (
    <form className="tool-form" onSubmit={onSubmit}>
      <h1>{tr(lang, 'poll.createTitle')}</h1>

      <fieldset className="field">
        <legend>{tr(lang, 'poll.title')}</legend>
        <div className="radio-group">
          <label className="field-check">
            <input
              type="radio"
              name="kind"
              checked={kind === 'single'}
              onChange={() => setKind('single')}
            />
            <span>{tr(lang, 'poll.singleChoice')}</span>
          </label>
          <label className="field-check">
            <input
              type="radio"
              name="kind"
              checked={kind === 'multiple'}
              onChange={() => setKind('multiple')}
            />
            <span>{tr(lang, 'poll.multipleChoice')}</span>
          </label>
          <label className="field-check">
            <input
              type="radio"
              name="kind"
              checked={kind === 'quiz'}
              onChange={() => setKind('quiz')}
            />
            <span>{tr(lang, 'poll.quiz')}</span>
          </label>
        </div>
      </fieldset>

      <label className="field">
        <span>{tr(lang, 'poll.question')}</span>
        <textarea
          value={question}
          maxLength={300}
          placeholder={tr(lang, 'poll.questionPlaceholder')}
          onChange={(e) => setQuestion(e.target.value)}
          rows={2}
          required
        />
      </label>

      <fieldset className="field">
        <legend>{tr(lang, 'poll.options')}</legend>
        {options.map((opt, i) => (
          <div key={i} className="option-row">
            {kind === 'quiz' ? (
              <input
                type="radio"
                name="correctOption"
                checked={correctOption === i}
                onChange={() => setCorrectOption(i)}
                aria-label={tr(lang, 'poll.correctAnswer')}
              />
            ) : null}
            <input
              type="text"
              value={opt}
              maxLength={100}
              placeholder={tr(lang, 'poll.optionPlaceholder', { n: formatNumber(i + 1, lang) })}
              onChange={(e) => setOption(i, e.target.value)}
              required
            />
            {options.length > POLL_LIMITS.optionsMin && (
              <button
                type="button"
                className="btn-icon"
                onClick={() => removeOption(i)}
                aria-label={tr(lang, 'common.delete')}
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {options.length < POLL_LIMITS.optionsMax && (
          <button type="button" className="btn-secondary" onClick={addOption}>
            {tr(lang, 'poll.addOption')}
          </button>
        )}
      </fieldset>

      {kind === 'multiple' && (
        <label className="field">
          <span>{tr(lang, 'poll.multipleChoice')}</span>
          <input
            type="number"
            min={1}
            max={Math.min(POLL_LIMITS.maxChoicesMax, options.length)}
            value={maxChoices}
            onChange={(e) => setMaxChoices(Number(e.target.value))}
          />
        </label>
      )}

      {kind === 'quiz' && (
        <label className="field">
          <span>{tr(lang, 'poll.explanation')}</span>
          <textarea
            value={explanation}
            placeholder={tr(lang, 'poll.explanationPlaceholder')}
            onChange={(e) => setExplanation(e.target.value)}
            rows={2}
          />
        </label>
      )}

      <label className="field-check">
        <input
          type="checkbox"
          checked={anonymous}
          onChange={(e) => setAnonymous(e.target.checked)}
        />
        <span>{tr(lang, 'poll.anonymous')}</span>
      </label>
      <p className="field-hint">{tr(lang, 'poll.anonymousHint')}</p>

      <label className="field">
        <span>{tr(lang, 'poll.deadline')}</span>
        <input
          type="datetime-local"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          required
        />
      </label>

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
