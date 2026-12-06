/**
 * Shared notice for Pro-gated tools: the server answered 403
 * `pro_required`, so the feature is locked on a free group. Shows the
 * localized Pro message and, when the caller can navigate there, an
 * upgrade button to the Subscription view.
 */
import type { ReactElement } from 'react';
import { ApiError } from '../api';
import { tr } from '../i18n';
import type { LanguageCode } from '../../../src/shared/languages.js';

interface ProGateNoticeProps {
  lang: LanguageCode;
  onUpgrade?: () => void;
}

/** True when the error is the server's Pro-gating response. */
export function isProRequired(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'pro_required';
}

export function ProGateNotice({ lang, onUpgrade }: ProGateNoticeProps): ReactElement {
  return (
    <div className="notice" role="alert">
      <p>{tr(lang, 'errors.proRequired')}</p>
      {onUpgrade && (
        <button type="button" className="btn-primary" onClick={onUpgrade}>
          {tr(lang, 'dashboard.upgradeToPro')}
        </button>
      )}
    </div>
  );
}
