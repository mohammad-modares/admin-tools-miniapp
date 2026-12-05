import type { ReactElement } from 'react';
import type { LanguageCode } from '../../../src/shared/languages.js';
import { tr } from '../i18n';

export function Spinner({ lang }: { lang: LanguageCode }): ReactElement {
  return (
    <div className="spinner-wrap" role="status" aria-label={tr(lang, 'common.loading')}>
      <div className="spinner" />
      <span>{tr(lang, 'common.loading')}</span>
    </div>
  );
}
