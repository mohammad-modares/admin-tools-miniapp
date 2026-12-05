/**
 * i18n tests: the five language files carry exactly the same keys as
 * English, `t()` falls back to English for a missing/unknown language,
 * and `{name}` placeholders are interpolated.
 */
import { describe, expect, it } from 'vitest';
import { LANGUAGE_CODES, type LanguageCode } from '../../src/shared/languages.js';
import {
  extraKeys,
  missingKeys,
  t,
} from '../../src/shared/i18n/index.js';

describe('translation key completeness', () => {
  for (const lang of LANGUAGE_CODES) {
    it(`${lang} has no missing keys`, () => {
      expect(missingKeys(lang)).toEqual([]);
    });
    it(`${lang} has no extra (stale) keys`, () => {
      expect(extraKeys(lang)).toEqual([]);
    });
  }
});

describe('t() fallback and interpolation', () => {
  it('falls back to English for an unknown language', () => {
    expect(t('xx' as LanguageCode, 'app.name')).toBe('Admin Tools');
    expect(t('xx' as LanguageCode, 'errors.notAdmin')).toBe(
      'Only a group admin can do that.',
    );
  });

  it('returns the key itself when it is missing everywhere', () => {
    expect(t('en', 'no.such.key' as never)).toBe('no.such.key');
  });

  it('interpolates {name} placeholders', () => {
    expect(
      t('en', 'dashboard.subscriptionActiveUntil', { date: '1 Jan 2027' }),
    ).toBe('Pro active until 1 Jan 2027');
    expect(t('en', 'giveaway.entries', { count: 42 })).toBe('42 entries');
    // t() substitutes the value verbatim; digit localization happens
    // in the caller via formatNumber (see lib/format.ts).
    expect(t('fa', 'giveaway.entries', { count: 42 })).toBe('42 شرکت‌کننده');
  });

  it('renders the same keys in every language', () => {
    for (const lang of LANGUAGE_CODES) {
      expect(t(lang, 'app.name').length).toBeGreaterThan(0);
      expect(t(lang, 'errors.generic').length).toBeGreaterThan(0);
      expect(t(lang, 'giveaway.verifyNote').length).toBeGreaterThan(0);
    }
  });
});
