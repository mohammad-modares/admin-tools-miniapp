import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { computeInitDataHash, validateInitData } from '../src/auth.js';

const TOKEN = 'test-token';

function buildInitData(overrides: Record<string, string> = {}, token = TOKEN): string {
  const authDate = Math.floor(Date.now() / 1000);
  const fields: Record<string, string> = {
    user: JSON.stringify({ id: 42, first_name: 'Test', username: 'tester', language_code: 'fa' }),
    auth_date: String(authDate),
    ...overrides,
  };
  const params = new URLSearchParams(fields);
  const hash = computeInitDataHash(params.toString(), token);
  params.set('hash', hash);
  return params.toString();
}

describe('validateInitData', () => {
  it('accepts a correctly signed initData', () => {
    const valid = validateInitData(buildInitData(), TOKEN);
    expect(valid).not.toBeNull();
    expect(valid?.user.id).toBe(42);
    expect(valid?.user.firstName).toBe('Test');
    expect(valid?.user.username).toBe('tester');
    expect(valid?.user.languageCode).toBe('fa');
  });

  it('rejects tampered user data', () => {
    const signed = buildInitData();
    const tampered = signed.replace('Test', 'Mallory');
    expect(validateInitData(tampered, TOKEN)).toBeNull();
  });

  it('rejects a wrong bot token', () => {
    expect(validateInitData(buildInitData(), 'wrong-token')).toBeNull();
  });

  it('rejects stale initData (older than 24h)', () => {
    const stale = buildInitData({
      auth_date: String(Math.floor(Date.now() / 1000) - 90_000),
    });
    expect(validateInitData(stale, TOKEN)).toBeNull();
  });

  it('rejects missing hash and missing user', () => {
    expect(validateInitData('user=%7B%22id%22%3A1%7D', TOKEN)).toBeNull();
    const noUser = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)) });
    const secret = createHmac('sha256', 'WebAppData').update(TOKEN, 'utf8').digest();
    const hash = createHmac('sha256', secret)
      .update(`auth_date=${noUser.get('auth_date')}`, 'utf8')
      .digest('hex');
    noUser.set('hash', hash);
    expect(validateInitData(noUser.toString(), TOKEN)).toBeNull();
  });

  it('rejects empty initData or empty token', () => {
    expect(validateInitData('', TOKEN)).toBeNull();
    expect(validateInitData(buildInitData(), '')).toBeNull();
  });
});
