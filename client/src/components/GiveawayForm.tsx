import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { isoToLocalInput, localInputToIso } from '../lib/format';
import { useMainButton } from '../lib/useMainButton';
import {
  parseChannels,
  validateGiveaway,
  type GiveawayFormValues,
} from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { GiveawayRow } from '../../../src/shared/types.js';
import { Spinner } from './Spinner';

interface GiveawayFormProps {
  groupId: number;
  lang: LanguageCode;
  onCreated: (giveaway: GiveawayRow & { published?: boolean }) => void;
  onCancel: () => void;
}

function defaultDeadline(): string {
  return isoToLocalInput(new Date(Date.now() + 86_400_000).toISOString());
}

export function GiveawayForm({
  groupId,
  lang,
  onCreated,
  onCancel,
}: GiveawayFormProps): ReactElement {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [winnerCount, setWinnerCount] = useState(1);
  const [reserveCount, setReserveCount] = useState(0);
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [channelsRaw, setChannelsRaw] = useState('');
  const [minMembershipDays, setMinMembershipDays] = useState(0);
  const [excludeRecentWinners, setExcludeRecentWinners] = useState(false);
  const [isPro, setIsPro] = useState(false);
  const [planLoading, setPlanLoading] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const sub = await api.subscription(groupId);
        if (!cancelled) setIsPro(sub.plan === 'pro' || sub.onTrial);
      } catch {
        /* Plan unknown — Pro-only fields stay editable; the server enforces the cap. */
        if (!cancelled) setIsPro(true);
      } finally {
        if (!cancelled) setPlanLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [groupId]);

  const submit = useCallback(async () => {
    const values: GiveawayFormValues = {
      title,
      description,
      winnerCount,
      reserveCount,
      deadlineAt: localInputToIso(deadline),
      channelsRaw,
      minMembershipDays,
      excludeRecentWinners,
    };
    const validationError = validateGiveaway(values);
    if (validationError) {
      setFormError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setFormError(null);
    setBusy(true);
    try {
      const row = await api.createGiveaway(groupId, {
        title: title.trim(),
        description: description.trim() || undefined,
        winnerCount,
        reserveCount,
        deadlineAt: localInputToIso(deadline),
        requiredChannels: parseChannels(channelsRaw) ?? [],
        ...(isPro && minMembershipDays > 0 ? { minMembershipDays } : {}),
        ...(isPro && excludeRecentWinners ? { excludeRecentWinners: true } : {}),
      });
      onCreated(row);
    } catch (err) {
      setFormError(errorText(err, lang));
    } finally {
      setBusy(false);
    }
  }, [
    title,
    description,
    winnerCount,
    reserveCount,
    deadline,
    channelsRaw,
    minMembershipDays,
    excludeRecentWinners,
    isPro,
    groupId,
    lang,
    onCreated,
  ]);

  useMainButton(tr(lang, 'common.create'), () => void submit(), !busy && !planLoading);

  if (planLoading) return <Spinner lang={lang} />;

  const onSubmit = (e: FormEvent): void => {
    e.preventDefault();
    void submit();
  };

  return (
    <form className="tool-form" onSubmit={onSubmit}>
      <h1>{tr(lang, 'giveaway.createTitle')}</h1>

      <label className="field">
        <span>{tr(lang, 'giveaway.prizeTitle')}</span>
        <input
          type="text"
          value={title}
          maxLength={128}
          placeholder={tr(lang, 'giveaway.titlePlaceholder')}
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

      <div className="field-row">
        <label className="field">
          <span>{tr(lang, 'giveaway.winnerCount')}</span>
          <input
            type="number"
            min={1}
            max={20}
            value={winnerCount}
            onChange={(e) => setWinnerCount(Number(e.target.value))}
            required
          />
        </label>
        <label className="field">
          <span>{tr(lang, 'giveaway.reserveCount')}</span>
          <input
            type="number"
            min={0}
            max={5}
            value={reserveCount}
            onChange={(e) => setReserveCount(Number(e.target.value))}
          />
        </label>
      </div>

      <label className="field">
        <span>{tr(lang, 'giveaway.deadline')}</span>
        <input
          type="datetime-local"
          value={deadline}
          onChange={(e) => setDeadline(e.target.value)}
          required
        />
      </label>

      <label className="field">
        <span>{tr(lang, 'giveaway.membership')}</span>
        <input
          type="text"
          value={channelsRaw}
          placeholder={tr(lang, 'giveaway.membershipNone')}
          onChange={(e) => setChannelsRaw(e.target.value)}
        />
        <span className="field-hint">{tr(lang, 'giveaway.membershipChannelsHint')}</span>
      </label>

      <label className="field">
        <span>{tr(lang, 'giveaway.seniority')}</span>
        <input
          type="number"
          min={0}
          value={minMembershipDays}
          disabled={!isPro}
          onChange={(e) => setMinMembershipDays(Number(e.target.value))}
        />
        {!isPro && <span className="field-hint">{tr(lang, 'subscription.freeLimitsNote')}</span>}
      </label>

      <label className="field-check">
        <input
          type="checkbox"
          checked={excludeRecentWinners}
          disabled={!isPro}
          onChange={(e) => setExcludeRecentWinners(e.target.checked)}
        />
        <span>{tr(lang, 'giveaway.excludePrevWinners')}</span>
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
