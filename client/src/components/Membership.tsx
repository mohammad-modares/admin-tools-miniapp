/**
 * Paid membership (config is Pro).
 *
 * Admins see the price / duration / enabled settings form, a note about
 * how memberships work (there is no member-list endpoint — memberships
 * activate automatically on payment), and a revoke box. Other members
 * see their own status and a Buy button: inside Telegram it opens the
 * Stars invoice with `WebApp.openInvoice`; outside Telegram the invoice
 * link is shown to tap instead.
 */
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { ApiError, api } from '../api';
import { errorText, tr } from '../i18n';
import { formatDate } from '../lib/format';
import { isTelegram, openInvoiceLink } from '../lib/telegram';
import { useIsAdmin } from '../lib/useIsAdmin';
import {
  MEMBERSHIP_LIMITS,
  validateMembershipSettings,
} from '../lib/validation';
import type { LanguageCode } from '../../../src/shared/languages.js';
import type { MembershipStatus, ModSettingsRow } from '../../../src/shared/types.js';
import { ErrorNotice } from './ErrorNotice';
import { ProGateNotice, isProRequired } from './ProGateNotice';
import { Spinner } from './Spinner';

interface MembershipProps {
  groupId: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
  onUpgrade?: () => void;
}

export function Membership({
  groupId,
  lang,
  timezone,
  onBack,
  onUpgrade,
}: MembershipProps): ReactElement {
  const isAdmin = useIsAdmin(groupId);
  const [status, setStatus] = useState<MembershipStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [settings, setSettings] = useState<ModSettingsRow | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsProGated, setSettingsProGated] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [priceStars, setPriceStars] = useState(50);
  const [days, setDays] = useState(30);
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null);
  const [settingsFormError, setSettingsFormError] = useState<string | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);

  const [revokeUserId, setRevokeUserId] = useState('');
  const [revokeNotice, setRevokeNotice] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  const [buyError, setBuyError] = useState<string | null>(null);
  const [buyNotice, setBuyNotice] = useState<string | null>(null);
  const [invoiceLink, setInvoiceLink] = useState<string | null>(null);
  const [buyBusy, setBuyBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setStatusError(null);
    try {
      setStatus(await api.getMembership(groupId));
    } catch (err) {
      setStatusError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [groupId, lang]);

  const loadSettings = useCallback(async () => {
    setSettingsError(null);
    setSettingsProGated(false);
    try {
      const row = await api.getModSettings(groupId);
      setSettings(row);
      setEnabled(row.paidMembershipEnabled);
      setPriceStars(row.membershipPriceStars);
      setDays(row.membershipDays);
    } catch (err) {
      if (isProRequired(err)) {
        setSettingsProGated(true);
      } else {
        setSettingsError(errorText(err, lang));
      }
    }
  }, [groupId, lang]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (isAdmin) void loadSettings();
  }, [isAdmin, loadSettings]);

  const saveSettings = useCallback(async () => {
    if (validateMembershipSettings({ priceStars, days })) {
      setSettingsFormError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setSettingsFormError(null);
    setSettingsNotice(null);
    setSettingsBusy(true);
    try {
      const row = await api.updateMonetizationSettings(groupId, {
        paidMembershipEnabled: enabled,
        membershipPriceStars: priceStars,
        membershipDays: days,
      });
      setSettings(row);
      setSettingsNotice(tr(lang, 'ui.membership.saved'));
    } catch (err) {
      setSettingsFormError(errorText(err, lang));
    } finally {
      setSettingsBusy(false);
    }
  }, [enabled, priceStars, days, groupId, lang]);

  const onSaveSettings = (e: FormEvent): void => {
    e.preventDefault();
    void saveSettings();
  };

  const revoke = useCallback(async () => {
    const userId = Number(revokeUserId.trim());
    if (!/^\d+$/.test(revokeUserId.trim()) || !Number.isFinite(userId) || userId <= 0) {
      setRevokeError(tr(lang, 'errors.invalidInput'));
      return;
    }
    setRevokeError(null);
    setRevokeNotice(null);
    setRevokeBusy(true);
    try {
      await api.revokeMembership(groupId, userId);
      setRevokeNotice(tr(lang, 'ui.membership.revoked'));
      setRevokeUserId('');
    } catch (err) {
      setRevokeError(errorText(err, lang));
    } finally {
      setRevokeBusy(false);
    }
  }, [revokeUserId, groupId, lang]);

  const buy = useCallback(async () => {
    setBuyError(null);
    setBuyNotice(null);
    setInvoiceLink(null);
    setBuyBusy(true);
    try {
      const { invoiceLink: link } = await api.buyMembership(groupId);
      if (!isTelegram()) {
        // Outside Telegram there is no invoice sheet — show the link.
        setInvoiceLink(link);
        return;
      }
      const paid = await openInvoiceLink(link);
      if (!paid) {
        setBuyError(tr(lang, 'subscription.paymentFailed'));
        return;
      }
      setBuyNotice(tr(lang, 'ui.membership.paid'));
      await loadStatus();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'already_member') {
        setBuyError(tr(lang, 'ui.membership.alreadyMember'));
      } else {
        setBuyError(errorText(err, lang));
      }
    } finally {
      setBuyBusy(false);
    }
  }, [groupId, lang, loadStatus]);

  if (loading) return <Spinner lang={lang} />;
  if (statusError) {
    return <ErrorNotice lang={lang} message={statusError} onRetry={() => void loadStatus()} />;
  }
  if (!status) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.membership.title')}</h1>

      {isAdmin ? (
        <>
          <section>
            <h2>{tr(lang, 'ui.membership.settingsTitle')}</h2>
            {settingsProGated ? (
              <ProGateNotice lang={lang} onUpgrade={onUpgrade} />
            ) : settingsError ? (
              <ErrorNotice lang={lang} message={settingsError} onRetry={() => void loadSettings()} />
            ) : !settings ? (
              <Spinner lang={lang} />
            ) : (
              <form className="tool-form" onSubmit={onSaveSettings}>
                <label className="field-check">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  <span>{tr(lang, 'ui.membership.enabled')}</span>
                </label>

                <label className="field">
                  <span>{tr(lang, 'ui.membership.priceStars')}</span>
                  <input
                    type="number"
                    min={MEMBERSHIP_LIMITS.priceMin}
                    max={MEMBERSHIP_LIMITS.priceMax}
                    value={priceStars}
                    onChange={(e) => setPriceStars(Number(e.target.value))}
                  />
                </label>

                <label className="field">
                  <span>{tr(lang, 'ui.membership.days')}</span>
                  <input
                    type="number"
                    min={MEMBERSHIP_LIMITS.daysMin}
                    max={MEMBERSHIP_LIMITS.daysMax}
                    value={days}
                    onChange={(e) => setDays(Number(e.target.value))}
                  />
                </label>

                {settingsFormError && (
                  <p className="field-error" role="alert">
                    {settingsFormError}
                  </p>
                )}
                {settingsNotice && (
                  <p className="success-line" role="status">
                    {settingsNotice}
                  </p>
                )}

                <div className="form-actions">
                  <button type="submit" className="btn-primary" disabled={settingsBusy}>
                    {tr(lang, 'common.save')}
                  </button>
                </div>
              </form>
            )}
          </section>

          <p className="muted">{tr(lang, 'ui.membership.membersNote')}</p>

          <section className="admin-actions">
            <h2>{tr(lang, 'ui.membership.revokeTitle')}</h2>
            <label className="field">
              <span>{tr(lang, 'ui.membership.revokeUserId')}</span>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={revokeUserId}
                onChange={(e) => setRevokeUserId(e.target.value)}
              />
            </label>
            {revokeError && (
              <p className="field-error" role="alert">
                {revokeError}
              </p>
            )}
            {revokeNotice && (
              <p className="success-line" role="status">
                {revokeNotice}
              </p>
            )}
            <button
              type="button"
              className="btn-danger"
              disabled={revokeBusy}
              onClick={() => void revoke()}
            >
              {tr(lang, 'ui.membership.revokeTitle')}
            </button>
          </section>
        </>
      ) : (
        <section>
          <h2>{tr(lang, 'ui.membership.statusTitle')}</h2>
          {status.active && status.expiresAt ? (
            <p className="notice">
              {tr(lang, 'ui.membership.activeUntil', {
                date: formatDate(status.expiresAt, lang, timezone),
              })}
            </p>
          ) : (
            <p className="muted">{tr(lang, 'ui.membership.notActive')}</p>
          )}

          {invoiceLink ? (
            <>
              <a
                className="btn-primary"
                href={invoiceLink}
                target="_blank"
                rel="noreferrer"
              >
                {tr(lang, 'ui.membership.openInvoice')}
              </a>
              <p className="muted">{tr(lang, 'ui.membership.invoiceHint')}</p>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={buyBusy || status.active}
              onClick={() => void buy()}
            >
              {tr(lang, 'ui.membership.buy')}
            </button>
          )}

          {buyError && (
            <p className="field-error" role="alert">
              {buyError}
            </p>
          )}
          {buyNotice && (
            <p className="success-line" role="status">
              {buyNotice}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
