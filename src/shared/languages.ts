/**
 * Language registry for Admin Tools.
 *
 * Eight languages — fa, en, ar, tr, es, ru, zh, hi — the first five the
 * same set as Kalameh, plus Russian, Chinese (Simplified) and Hindi
 * added Dec 2026. fa is the product's flagship language; en is the
 * fallback when Telegram reports a language outside the eight.
 *
 * Telegram sends the user's language as a BCP-47 code
 * (initDataUnsafe.user.language_code, e.g. 'en', 'es-ES', 'ar-SA').
 * `matchLanguageCode` maps that to a supported language; anything
 * unsupported returns null so the caller falls back to DEFAULT_LANGUAGE.
 */
export type LanguageCode = 'fa' | 'ar' | 'tr' | 'es' | 'en' | 'ru' | 'zh' | 'hi';

export interface LanguageDef {
  code: LanguageCode;
  /** Display name in the language's own script (shown in the selector). */
  name: string;
  /** BCP-47 tag for Intl formatting. */
  bcp47: string;
  dir: 'rtl' | 'ltr';
}

export const LANGUAGES: LanguageDef[] = [
  { code: 'fa', name: 'فارسی', bcp47: 'fa-IR', dir: 'rtl' },
  { code: 'en', name: 'English', bcp47: 'en-US', dir: 'ltr' },
  { code: 'ar', name: 'العربية', bcp47: 'ar', dir: 'rtl' },
  { code: 'tr', name: 'Türkçe', bcp47: 'tr-TR', dir: 'ltr' },
  { code: 'es', name: 'Español', bcp47: 'es-ES', dir: 'ltr' },
  { code: 'ru', name: 'Русский', bcp47: 'ru-RU', dir: 'ltr' },
  { code: 'zh', name: '简体中文', bcp47: 'zh-Hans-CN', dir: 'ltr' },
  { code: 'hi', name: 'हिन्दी', bcp47: 'hi-IN', dir: 'ltr' },
];

/** Fallback language when Telegram reports an unsupported language. */
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export const LANGUAGE_CODES: LanguageCode[] = LANGUAGES.map((l) => l.code);

export function languageDef(code: LanguageCode): LanguageDef {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[1];
}

export function isSupportedLanguage(code: string): code is LanguageCode {
  return (LANGUAGE_CODES as string[]).includes(code);
}

/**
 * Map a Telegram / BCP-47 language code to a supported language.
 * Accepts 'en', 'en-US', 'es_ES', 'AR' … — anything else returns null
 * so the caller can fall back to the default.
 */
export function matchLanguageCode(raw: string | null | undefined): LanguageCode | null {
  if (!raw) return null;
  const primary = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (isSupportedLanguage(primary)) return primary;
  return null;
}
