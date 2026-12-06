import type { LanguageCode } from '../languages.js';
import { ar } from './ar.js';
import { en, type TranslationKey } from './en.js';
import { es } from './es.js';
import { fa } from './fa.js';
import { hi } from './hi.js';
import { ru } from './ru.js';
import { tr } from './tr.js';
import { zh } from './zh.js';

/**
 * Translation registry — one file per language, same keys everywhere.
 * Adding a language = one file + one line here (same pattern as Kalameh).
 *
 * NOTE: non-English strings are first drafts (machine draft + author
 * review). Money and draw-transparency strings MUST get a native-speaker
 * review before launch (spec §9) — see README.md.
 */
export const TRANSLATIONS: Record<LanguageCode, Record<TranslationKey, string>> = {
  fa,
  en,
  ar,
  tr,
  es,
  ru,
  zh,
  hi,
};

/** All keys, from the English source of truth. */
export const ALL_KEYS: TranslationKey[] = Object.keys(en) as TranslationKey[];

/** Keys missing from a language file (empty = complete). */
export function missingKeys(lang: LanguageCode): TranslationKey[] {
  const have = new Set(Object.keys(TRANSLATIONS[lang]));
  return ALL_KEYS.filter((k) => !have.has(k));
}

/** Keys present in a language file but not in English (stale keys). */
export function extraKeys(lang: LanguageCode): string[] {
  const want = new Set<string>(ALL_KEYS);
  return Object.keys(TRANSLATIONS[lang]).filter((k) => !want.has(k));
}

export type TranslationVars = Record<string, string | number>;

/**
 * Translate a key, filling `{name}` placeholders. Falls back to English
 * when the key is missing in the requested language, and to the key
 * itself when it is missing everywhere (never crash on a missing string).
 */
export function t(
  lang: LanguageCode,
  key: TranslationKey,
  vars?: TranslationVars,
): string {
  const dict = TRANSLATIONS[lang] ?? TRANSLATIONS.en;
  let text = dict[key] ?? TRANSLATIONS.en[key] ?? key;
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

export type { TranslationKey };
