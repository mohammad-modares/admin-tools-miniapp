import type { ReactElement } from 'react';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { tr } from '../i18n';

interface ErrorNoticeProps {
  lang: LanguageCode;
  message: string;
  onRetry?: () => void;
}

export function ErrorNotice({ lang, message, onRetry }: ErrorNoticeProps): ReactElement {
  return (
    <div className="error-panel" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          {tr(lang, 'common.retry')}
        </button>
      )}
    </div>
  );
}
