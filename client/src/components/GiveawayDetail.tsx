import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { api, ApiError } from '../api';
import { errorText, tr } from '../i18n';
import { formatDeadline, formatNumber } from '../lib/format';
import { hapticNotification } from '../lib/telegram';
import { useIsAdmin } from '../lib/useIsAdmin';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { WINNER_CLAIM_HOURS } from '../../../src/shared/pricing.js';
import type { GiveawayDetail as GiveawayDetailData } from '../../../src/shared/types.js';
import { CopyButton } from './CopyButton';
import { ErrorNotice } from './ErrorNotice';
import { Spinner } from './Spinner';

interface GiveawayDetailProps {
  id: number;
  lang: LanguageCode;
  timezone?: string;
  onBack: () => void;
}

/** Status label; 'frozen' has no common.* key, so the raw status is shown. */
function giveawayStatusLabel(status: string, lang: LanguageCode): string {
  switch (status) {
    case 'active':
      return tr(lang, 'common.active');
    case 'cancelled':
      return tr(lang, 'common.cancelled');
    case 'drawn':
      return tr(lang, 'common.drawn');
    case 'draft':
      return tr(lang, 'common.draft');
    case 'frozen':
      return tr(lang, 'common.frozen');
    default:
      return status;
  }
}

/** Localize a stored ineligibility reason code; unknown codes pass through. */
function reasonLabel(reason: string, lang: LanguageCode): string {
  switch (reason) {
    case 'left_group':
      return tr(lang, 'giveaway.reasonLeftGroup');
    case 'is_bot':
      return tr(lang, 'giveaway.reasonIsBot');
    case 'unclaimed_48h':
      return tr(lang, 'giveaway.reasonUnclaimed');
    default:
      return reason;
  }
}

export function GiveawayDetail({ id, lang, timezone, onBack }: GiveawayDetailProps): ReactElement {
  const [detail, setDetail] = useState<GiveawayDetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const isAdmin = useIsAdmin(detail?.giveaway.groupId ?? null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDetail(await api.giveaway(id));
    } catch (err) {
      setError(errorText(err, lang));
    } finally {
      setLoading(false);
    }
  }, [id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = useCallback(
    async (fn: () => Promise<GiveawayDetailData>, onError?: (err: unknown) => string | null) => {
      setActionError(null);
      setBusy(true);
      try {
        const res = await fn();
        setDetail(res);
        hapticNotification('success');
      } catch (err) {
        setActionError(onError?.(err) ?? errorText(err, lang));
        hapticNotification('error');
      } finally {
        setBusy(false);
      }
    },
    [lang],
  );

  if (loading) return <Spinner lang={lang} />;
  if (error) return <ErrorNotice lang={lang} message={error} onRetry={() => void load()} />;
  if (!detail) return <ErrorNotice lang={lang} message={tr(lang, 'common.error')} />;

  const { giveaway, entries, myEntry, eligibleCount } = detail;
  const isDrawn = giveaway.status === 'drawn';
  const isActive = giveaway.status === 'active';
  const isFrozen = giveaway.status === 'frozen';
  const isCancelled = giveaway.status === 'cancelled';
  const entryById = new Map(entries.map((e) => [e.userId, e]));
  const winners = giveaway.winnerIds
    .map((uid) => entryById.get(uid))
    .filter((e): e is NonNullable<typeof e> => e !== undefined);
  const reserves = giveaway.reserveIds
    .map((uid) => entryById.get(uid))
    .filter((e): e is NonNullable<typeof e> => e !== undefined);
  const validEntries = entries.filter((e) => e.status === 'valid');
  const ineligibleEntries = entries.filter((e) => e.status === 'ineligible');
  const iAmWinner = myEntry?.prizeRole === 'winner';
  const iAmReserve = myEntry?.prizeRole === 'reserve';

  const enterErrorText = (err: unknown): string | null => {
    if (
      err instanceof ApiError &&
      err.code === 'not_member' &&
      giveaway.requiredChannels.length > 0
    ) {
      return tr(lang, 'giveaway.joinChannelsFirst');
    }
    return null;
  };

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{giveaway.title}</h1>
      {giveaway.description && <p className="tool-description">{giveaway.description}</p>}

      <dl className="detail-meta">
        <div>
          <dt>{tr(lang, 'giveaway.title')}</dt>
          <dd>{giveawayStatusLabel(giveaway.status, lang)}</dd>
        </div>
        <div>
          <dt>{tr(lang, 'giveaway.deadline')}</dt>
          <dd>{formatDeadline(giveaway.deadlineAt, lang, timezone)}</dd>
        </div>
        <div>
          <dt>{tr(lang, 'common.participants')}</dt>
          <dd>
            {tr(lang, 'giveaway.entries', { count: formatNumber(eligibleCount, lang) })}
          </dd>
        </div>
      </dl>

      {isFrozen && <p className="notice">{tr(lang, 'giveaway.frozenNote')}</p>}
      {isCancelled && giveaway.cancelReason && (
        <p className="notice">
          {tr(lang, 'common.cancelled')}: {giveaway.cancelReason}
        </p>
      )}
      {myEntry?.status === 'ineligible' && myEntry.ineligibleReason && (
        <p className="field-error">
          {tr(lang, 'giveaway.notEligible', { reason: reasonLabel(myEntry.ineligibleReason, lang) })}
        </p>
      )}

      {/* ---- Participation ---- */}
      {isActive && !myEntry && (
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() =>
            void runAction(() => api.enterGiveaway(id), enterErrorText)
          }
        >
          {tr(lang, 'giveaway.enter')}
        </button>
      )}
      {isActive && myEntry && myEntry.status === 'valid' && (
        <div className="my-state">
          <p className="success-line">✓ {tr(lang, 'giveaway.entered')}</p>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void runAction(() => api.withdrawGiveaway(id))}
          >
            {tr(lang, 'giveaway.withdraw')}
          </button>
        </div>
      )}
      {isActive && myEntry && myEntry.status === 'withdrawn' && (
        <div className="my-state">
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() =>
              void runAction(() => api.enterGiveaway(id), enterErrorText)
            }
          >
            {tr(lang, 'giveaway.enter')}
          </button>
        </div>
      )}

      {/* ---- Claim (winners only, 48 h window enforced server-side) ---- */}
      {isDrawn && iAmWinner && !myEntry?.claimedAt && (
        <div className="claim-box">
          <p className="muted">
            {tr(lang, 'giveaway.claimBefore', { hours: formatNumber(WINNER_CLAIM_HOURS, lang) })}
          </p>
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void runAction(() => api.claimGiveaway(id))}
          >
            {tr(lang, 'giveaway.claimPrize')}
          </button>
        </div>
      )}
      {isDrawn && iAmWinner && myEntry?.claimedAt && (
        <p className="success-line">✓ {tr(lang, 'giveaway.claimPrize')}</p>
      )}
      {isDrawn && iAmReserve && (
        <p className="muted">
          {tr(lang, 'giveaway.reserves')}:{' '}
          {tr(lang, 'giveaway.claimBefore', { hours: formatNumber(WINNER_CLAIM_HOURS, lang) })}
        </p>
      )}

      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}

      {/* ---- Draw transparency ---- */}
      <section className="hash-section" aria-label={tr(lang, 'giveaway.commitment')}>
        <h2>{tr(lang, 'giveaway.commitment')}</h2>
        <div className="hash-row">
          <code className="hash-value">{giveaway.seedCommitment}</code>
          <CopyButton
            lang={lang}
            value={giveaway.seedCommitment}
            label={tr(lang, 'common.copied')}
          />
        </div>
        {isDrawn && giveaway.listHash && (
          <>
            <h3>{tr(lang, 'giveaway.listHash')}</h3>
            <div className="hash-row">
              <code className="hash-value">{giveaway.listHash}</code>
              <CopyButton
                lang={lang}
                value={giveaway.listHash}
                label={tr(lang, 'common.copied')}
              />
            </div>
          </>
        )}
        {isDrawn && giveaway.seed && (
          <>
            <h3>{tr(lang, 'giveaway.revealedSeed')}</h3>
            <div className="hash-row">
              <code className="hash-value">{giveaway.seed}</code>
              <CopyButton
                lang={lang}
                value={giveaway.seed}
                label={tr(lang, 'common.copied')}
              />
            </div>
            <p className="muted">{tr(lang, 'giveaway.verifyNote')}</p>
          </>
        )}
      </section>

      {/* ---- Winners & reserves ---- */}
      {isDrawn && (
        <section>
          <h2>{tr(lang, 'common.winners')}</h2>
          {winners.length > 0 && (
            <ul className="name-list">
              {winners.map((w) => (
                <li key={w.userId}>
                  {w.firstName}
                  {w.claimedAt ? ' ✓' : ''}
                </li>
              ))}
            </ul>
          )}
          {reserves.length > 0 && (
            <>
              <h3>{tr(lang, 'giveaway.reserves')}</h3>
              <ul className="name-list">
                {reserves.map((r) => (
                  <li key={r.userId}>{r.firstName}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {/* ---- Entries ---- */}
      <section>
        <h2>{tr(lang, 'common.participants')}</h2>
        {validEntries.length > 0 && (
          <ul className="name-list">
            {validEntries.map((e) => (
              <li key={e.userId}>{e.firstName}</li>
            ))}
          </ul>
        )}
        {ineligibleEntries.length > 0 && (
          <ul className="name-list ineligible-list">
            {ineligibleEntries.map((e) => (
              <li key={e.userId}>
                {e.firstName}
                {e.ineligibleReason ? (
                  <span className="muted"> — {reasonLabel(e.ineligibleReason, lang)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---- Admin actions ---- */}
      {isAdmin && isActive && (
        <section className="admin-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() => void runAction(() => api.runGiveawayEarly(id))}
          >
            {tr(lang, 'giveaway.runEarly')}
          </button>
          {!showCancel ? (
            <button
              type="button"
              className="btn-danger"
              onClick={() => setShowCancel(true)}
            >
              {tr(lang, 'giveaway.cancelGiveaway')}
            </button>
          ) : (
            <div className="cancel-box">
              <label className="field">
                <span>{tr(lang, 'giveaway.cancelReason')}</span>
                <input
                  type="text"
                  value={cancelReason}
                  maxLength={512}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </label>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn-danger"
                  disabled={busy || cancelReason.trim().length === 0}
                  onClick={() => void runAction(() => api.cancelGiveaway(id, cancelReason.trim()))}
                >
                  {tr(lang, 'common.confirm')}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowCancel(false)}
                >
                  {tr(lang, 'common.cancel')}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      <CopyButton
        lang={lang}
        value={`${window.location.origin}/r/${giveaway.publicToken}`}
        label={tr(lang, 'common.shareLink')}
      />
    </div>
  );
}
