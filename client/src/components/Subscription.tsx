import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { daysUntil, formatDate, formatNumber } from '../lib/format';
import { hapticNotification, isTelegram, openInvoiceLink } from '../lib/telegram';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { PRO_PRICE_STARS, TRIAL_DAYS } from '../../../src/shared/pricing.js';
import type { SubscriptionResponse } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface SubscriptionProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
}

const FEATURE_KEYS = [
  'subscription.featureUnlimitedGiveaways',
  'subscription.featureUnlimitedPolls',
  'subscription.featureUnlimitedEvents',
  'subscription.featureCsv',
  'subscription.featureNoBranding',
] as const;

export function Subscription({ groupId, lang, timezone, onBack }: SubscriptionProps): ReactElement {
  const [sub, setSub] = useState<SubscriptionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [chargeId, setChargeId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSub(await api.subscription(groupId));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  // Prefill the refund charge id with the group's latest confirmed payment.
  useEffect(() => {
    if (sub?.lastChargeId && chargeId === '') {
      setChargeId(sub.lastChargeId);
    }
  }, [sub, chargeId]);

  const startTrial = useCallback(async () => {
    setActionError(null);
    setNotice(null);
    setBusy(true);
    try {
      setSub(await api.startTrial(groupId));
      hapticNotification('success');
    } catch (err) {
      setActionError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [groupId, lang]);

  const pay = useCallback(async () => {
    setActionError(null);
    setNotice(null);
    if (!isTelegram()) {
      setActionError(tr(lang, 'subscription.paymentFailed'));
      return;
    }
    setBusy(true);
    try {
      const { invoiceLink } = await api.subscribe(groupId);
      const paid = await openInvoiceLink(invoiceLink);
      if (!paid) {
        setActionError(tr(lang, 'subscription.paymentFailed'));
        return;
      }
      hapticNotification('success');
      await load();
    } catch (err) {
      setActionError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [groupId, lang, load]);

  const refund = useCallback(async () => {
    if (chargeId.trim().length === 0) {
      setActionError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setActionError(null);
    setNotice(null);
    setBusy(true);
    try {
      setSub(await api.refund(groupId, chargeId.trim()));
      setNotice(tr(lang, 'subscription.refunded'));
      setChargeId('');
      hapticNotification('success');
    } catch (err) {
      setActionError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [groupId, chargeId, lang]);

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!sub) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const isPro = sub.plan === 'pro';
  const trialAvailable = !isPro && !sub.onTrial && sub.trialEndsAt === null;

  return (
    <div className="subscription">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'subscription.title')}</h1>

      <p className="sub-price">
        {tr(lang, 'subscription.pricePerMonth', { price: formatNumber(PRO_PRICE_STARS, lang) })}
      </p>
      <p className="muted">
        {tr(lang, 'subscription.perGroup')} ·{' '}
        {tr(lang, 'subscription.trialDays', { days: formatNumber(TRIAL_DAYS, lang) })}
      </p>

      {isPro && sub.subscriptionEndsAt && (
        <p className="notice">
          {tr(lang, 'subscription.activeUntil', {
            date: formatDate(sub.subscriptionEndsAt, lang, timezone),
          })}
        </p>
      )}
      {sub.onTrial && sub.trialEndsAt && (
        <p className="notice">
          {tr(lang, 'dashboard.trialEndsIn', {
            days: formatNumber(Math.max(0, daysUntil(sub.trialEndsAt)), lang),
          })}
        </p>
      )}
      {!isPro && !sub.onTrial && (
        <p className="muted">{tr(lang, 'subscription.freeLimitsNote')}</p>
      )}

      <section>
        <h2>{tr(lang, 'subscription.features')}</h2>
        <ul className="feature-list">
          {FEATURE_KEYS.map((key) => (
            <li key={key}>{tr(lang, key)}</li>
          ))}
        </ul>
      </section>

      {trialAvailable && (
        <div className="trial-box">
          <p className="muted">{tr(lang, 'subscription.trialNote')}</p>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void startTrial()}
          >
            {tr(lang, 'subscription.trialDays', { days: formatNumber(TRIAL_DAYS, lang) })}
          </button>
        </div>
      )}

      <button
        type="button"
        className="btn-primary"
        disabled={busy}
        onClick={() => void pay()}
      >
        {isPro ? tr(lang, 'subscription.renew') : tr(lang, 'subscription.payWithStars')}
      </button>

      {isPro && (
        <div className="refund-box">
          <label className="field">
            <span>{tr(lang, 'subscription.refund')}</span>
            <input
              type="text"
              value={chargeId}
              onChange={(e) => setChargeId(e.target.value)}
              dir="ltr"
            />
          </label>
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={() => void refund()}
          >
            {tr(lang, 'subscription.refund')}
          </button>
        </div>
      )}

      {notice && (
        <p className="success-line" role="status">
          {notice}
        </p>
      )}
      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}
    </div>
  );
}
