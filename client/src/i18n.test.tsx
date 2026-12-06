/**
 * i18n tests: the eight language files carry exactly the same keys as
 * English, `t()` falls back to English for a missing/unknown language,
 * `{name}` placeholders are interpolated, the picker lists all eight
 * languages, and Telegram/BCP-47 codes map to the new languages.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  LANGUAGES,
  LANGUAGE_CODES,
  matchLanguageCode,
  type LanguageCode,
} from '../../src/shared/languages.js';
import {
  extraKeys,
  missingKeys,
  t,
} from '../../src/shared/i18n/index.js';
import { LanguagePicker } from './i18n';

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

describe('language registry', () => {
  it('registers eight languages, including ru, zh and hi', () => {
    expect(LANGUAGES).toHaveLength(8);
    expect(LANGUAGE_CODES).toEqual([
      'fa',
      'en',
      'ar',
      'tr',
      'es',
      'ru',
      'zh',
      'hi',
    ]);
  });

  it('maps Telegram / BCP-47 codes to the new languages', () => {
    expect(matchLanguageCode('ru')).toBe('ru');
    expect(matchLanguageCode('ru-RU')).toBe('ru');
    expect(matchLanguageCode('zh')).toBe('zh');
    expect(matchLanguageCode('zh-Hans')).toBe('zh');
    expect(matchLanguageCode('zh-CN')).toBe('zh');
    expect(matchLanguageCode('hi')).toBe('hi');
    expect(matchLanguageCode('hi-IN')).toBe('hi');
  });

  it('still falls back to null for unsupported codes', () => {
    expect(matchLanguageCode('de')).toBeNull();
    expect(matchLanguageCode('ja-JP')).toBeNull();
    expect(matchLanguageCode(null)).toBeNull();
  });
});

describe('language picker', () => {
  it('lists all eight languages by their native names', () => {
    render(
      <LanguagePicker lang="en" value="en" onChange={() => {}} />,
    );
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(8);
    expect(options.map((o) => o.textContent)).toEqual([
      'فارسی',
      'English',
      'العربية',
      'Türkçe',
      'Español',
      'Русский',
      '简体中文',
      'हिन्दी',
    ]);
  });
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

  it('translates into ru, zh and hi instead of falling back to English', () => {
    expect(t('ru', 'common.save')).toBe('Сохранить');
    expect(t('ru', 'ui.verify.button')).toBe('Я не бот');
    expect(t('zh', 'common.save')).toBe('保存');
    expect(t('zh', 'ui.verify.button')).toBe('我不是机器人');
    expect(t('hi', 'common.save')).toBe('सहेजें');
    expect(t('hi', 'ui.verify.button')).toBe('मैं बॉट नहीं हूँ');
    // Placeholders survive translation in the new languages.
    expect(t('ru', 'giveaway.entries', { count: 3 })).toBe('3 участников');
    expect(t('zh', 'giveaway.entries', { count: 3 })).toBe('3 人参与');
    expect(t('hi', 'giveaway.entries', { count: 3 })).toBe('3 प्रविष्टियाँ');
  });
});
