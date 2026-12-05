import { describe, expect, it } from 'vitest';
import { LANGUAGE_CODES } from '../../src/shared/languages.js';
import { extraKeys, missingKeys } from '../../src/shared/i18n/index.js';

describe('i18n key completeness', () => {
  for (const lang of LANGUAGE_CODES) {
    it(`${lang} has no missing keys`, () => {
      expect(missingKeys(lang)).toEqual([]);
    });
    it(`${lang} has no extra keys`, () => {
      expect(extraKeys(lang)).toEqual([]);
    });
  }
});
