/**
 * Member verification (tool 1): opened from the bot's group message via
 * the `verify_<groupId>` deep link. A new member taps "I'm not a bot";
 * the server lifts the verification send-restriction for the caller.
 * `verified: false` means the caller was never restricted for
 * verification — nothing to do, and the view says so.
 */
import { useCallback, useState } from 'react';
import type { ReactElement } from 'react';
import { api } from '../api';
import { errorText, tr } from '../i18n';
import { hapticNotification } from '../lib/telegram';
import type { LanguageCode } from '../../../src/shared/languages.js';

interface VerifyViewProps {
  groupId: number;
  lang: LanguageCode;
  onBack: () => void;
}

export function VerifyView({ groupId, lang, onBack }: VerifyViewProps): ReactElement {
  const [verified, setVerified] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const verify = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.verifyMember(groupId);
      setVerified(res.verified);
      hapticNotification(res.verified ? 'success' : 'warning');
    } catch (err) {
      setError(errorText(err, lang));
      hapticNotification('error');
    } finally {
      setBusy(false);
    }
  }, [groupId, lang]);

  return (
    <div className="tool-detail">
      <button type="button" className="btn-back" onClick={onBack}>
        {tr(lang, 'common.back')}
      </button>
      <h1>{tr(lang, 'ui.verify.title')}</h1>
      <p>{tr(lang, 'ui.verify.description')}</p>

      {verified === true && (
        <p className="success-line" role="status">
          {tr(lang, 'ui.verify.success')}
        </p>
      )}
      {verified === false && (
        <p className="notice" role="status">
          {tr(lang, 'ui.verify.notRestricted')}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      {verified !== true && (
        <button
          type="button"
          className="btn-primary"
          disabled={busy}
          onClick={() => void verify()}
        >
          {tr(lang, 'ui.verify.button')}
        </button>
      )}
    </div>
  );
}
