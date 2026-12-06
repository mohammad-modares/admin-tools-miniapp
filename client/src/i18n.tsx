/**
 * UI language state for the Mini App.
 *
 * All strings come from the shared translation files
 * (`src/shared/i18n/*`); this module only picks the language and binds
 * `t()` to it — no string is hardcoded here.
 *
 * Priority: an explicit choice stored from a previous visit, Telegram's
 * language for this user, then the default (en). The group's default
 * language (from the dashboard response) is applied by the App when
 * neither of the first two produced a choice — the group language drives
 * bot messages, the user's own language drives this UI.
 */
import { useEffect } from 'react';
import type { ReactElement } from 'react';
import {
  DEFAULT_LANGUAGE,
  isSupportedLanguage,
  LANGUAGES,
  languageDef,
  matchLanguageCode,
  type LanguageCode,
} from '../../src/shared/languages.js';
import {
  t as translate,
  type TranslationKey,
  type TranslationVars,
} from '../../src/shared/i18n/index.js';
import { telegramLanguageCode } from './lib/telegram';
import { ApiError } from './api';

export const LANG_STORAGE_KEY = 'admintools:lang';

/** Translate a key in the given language (falls back to English). */
export function tr(
  lang: LanguageCode,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  return translate(lang, key, vars);
}

/**
 * Initial language: stored choice, then Telegram's language, then the
 * default. The group default is layered on later by the App (see above).
 */
export function resolveInitialLanguage(): LanguageCode {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    if (stored && isSupportedLanguage(stored)) return stored;
  } catch {
    /* Storage unavailable — fall through to detection. */
  }
  return matchLanguageCode(telegramLanguageCode()) ?? DEFAULT_LANGUAGE;
}

export function persistLanguage(lang: LanguageCode): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* Storage unavailable — the choice just won't survive a reload. */
  }
}

/** Whether the user has an explicit stored language choice. */
export function hasStoredLanguage(): boolean {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    return stored !== null && isSupportedLanguage(stored);
  } catch {
    return false;
  }
}

/** Whether Telegram reported a supported language for this user. */
export function hasTelegramLanguage(): boolean {
  return matchLanguageCode(telegramLanguageCode()) !== null;
}

/**
 * Map a server error code to its localized string. Server codes are
 * snake_case (`not_admin`); the i18n keys are camelCase (`errors.notAdmin`).
 * Unknown codes and network failures fall back to `errors.generic` —
 * a raw code is never shown to the user.
 */
const ERROR_KEY_MAP: Record<string, TranslationKey> = {
  not_admin: 'errors.notAdmin',
  not_member: 'errors.notMember',
  already_entered: 'errors.alreadyEntered',
  giveaway_closed: 'errors.giveawayClosed',
  poll_closed: 'errors.pollClosed',
  event_full: 'errors.eventFull',
  payment_failed: 'errors.paymentFailed',
  not_found: 'errors.notFound',
  invalid_input: 'errors.invalidInput',
  rate_limited: 'errors.rateLimited',
  pro_required: 'errors.proRequired',
  generic: 'errors.generic',
  network: 'errors.generic',
};

export function errorText(err: unknown, lang: LanguageCode): string {
  if (err instanceof ApiError && err.code) {
    const key = ERROR_KEY_MAP[err.code] ?? 'errors.generic';
    return translate(lang, key);
  }
  return translate(lang, 'errors.generic');
}

/** Props shared by every component that renders localized UI. */
export interface LangProps {
  lang: LanguageCode;
}

export function useDocumentLanguage(lang: LanguageCode): void {
  const def = languageDef(lang);
  useEffect(() => {
    document.documentElement.lang = def.bcp47;
    document.documentElement.dir = def.dir;
  }, [def.bcp47, def.dir]);
}

// ---------------------------------------------------------------------------
// LanguagePicker — the language selector used on the dashboard.
// ---------------------------------------------------------------------------

interface LanguagePickerProps extends LangProps {
  value: LanguageCode;
  onChange: (lang: LanguageCode) => void;
  /** Also persist the choice as the user's own language (Mini App UI). */
  persist?: boolean;
}

export function LanguagePicker({
  lang,
  value,
  onChange,
  persist = true,
}: LanguagePickerProps): ReactElement {
  return (
    <label className="language-picker">
      <span className="language-picker-label">
        {translate(lang, 'common.language')}
      </span>
      <select
        className="language-select"
        value={value}
        aria-label={translate(lang, 'common.language')}
        onChange={(e) => {
          const next = e.target.value;
          if (isSupportedLanguage(next)) {
            if (persist) persistLanguage(next);
            onChange(next);
          }
        }}
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
    </label>
  );
}
