/**
 * Router tests: `start_param` deep links from t.me group messages
 * (`poll_12`, `giveaway_3`, `event_5`, `group_-100...`) resolve to the
 * right view, and the legacy `?tool=` / `?groupId=` params keep working.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { parseInitialRoute, parseStartParam } from './routes';

function setUrl(url: string): void {
  window.history.pushState({}, '', url);
}

afterEach(() => {
  window.history.pushState({}, '', '/');
});

describe('parseStartParam', () => {
  it('parses tool deep links', () => {
    expect(parseStartParam('poll_12')).toEqual({ view: 'tool', kind: 'poll', id: 12 });
    expect(parseStartParam('giveaway_3')).toEqual({
      view: 'tool',
      kind: 'giveaway',
      id: 3,
    });
    expect(parseStartParam('event_5')).toEqual({ view: 'tool', kind: 'event', id: 5 });
  });

  it('parses group deep links (negative and positive ids)', () => {
    expect(parseStartParam('group_-100123')).toEqual({
      view: 'dashboard',
      groupId: -100123,
    });
    expect(parseStartParam('group_123')).toEqual({ view: 'dashboard', groupId: 123 });
  });

  it('parses member-verification deep links', () => {
    expect(parseStartParam('verify_-100123')).toEqual({
      view: 'verify',
      groupId: -100123,
    });
    expect(parseStartParam('verify_123')).toEqual({ view: 'verify', groupId: 123 });
  });

  it('parses membership deep links (negative and positive ids)', () => {
    expect(parseStartParam('membership_-100123')).toEqual({
      view: 'membership',
      groupId: -100123,
    });
    expect(parseStartParam('membership_123')).toEqual({
      view: 'membership',
      groupId: 123,
    });
  });

  it('rejects anything unrecognized', () => {
    expect(parseStartParam(null)).toBeNull();
    expect(parseStartParam(undefined)).toBeNull();
    expect(parseStartParam('')).toBeNull();
    expect(parseStartParam('foo')).toBeNull();
    expect(parseStartParam('poll_abc')).toBeNull();
    expect(parseStartParam('poll:12')).toBeNull();
    expect(parseStartParam('group_0')).toBeNull();
    expect(parseStartParam('group_')).toBeNull();
    expect(parseStartParam('verify_0')).toBeNull();
    expect(parseStartParam('verify_')).toBeNull();
    expect(parseStartParam('verify_abc')).toBeNull();
    expect(parseStartParam('membership_0')).toBeNull();
    expect(parseStartParam('membership_')).toBeNull();
    expect(parseStartParam('membership_abc')).toBeNull();
  });
});

describe('parseInitialRoute', () => {
  it('reads tgWebAppStartParam from the URL query', () => {
    setUrl('/?tgWebAppStartParam=poll_7');
    expect(parseInitialRoute()).toEqual({ view: 'tool', kind: 'poll', id: 7 });
    setUrl('/?tgWebAppStartParam=group_-100123');
    expect(parseInitialRoute()).toEqual({ view: 'dashboard', groupId: -100123 });
    setUrl('/?tgWebAppStartParam=verify_-100123');
    expect(parseInitialRoute()).toEqual({ view: 'verify', groupId: -100123 });
    setUrl('/?tgWebAppStartParam=membership_-100123');
    expect(parseInitialRoute()).toEqual({ view: 'membership', groupId: -100123 });
  });

  it('keeps the legacy ?tool= param working', () => {
    setUrl('/?tool=poll:7');
    expect(parseInitialRoute()).toEqual({ view: 'tool', kind: 'poll', id: 7 });
    setUrl('/?tool=giveaway:2');
    expect(parseInitialRoute()).toEqual({ view: 'tool', kind: 'giveaway', id: 2 });
  });

  it('keeps the legacy ?groupId= param working', () => {
    setUrl('/?groupId=-100123');
    expect(parseInitialRoute()).toEqual({ view: 'dashboard', groupId: -100123 });
  });

  it('returns none with no params', () => {
    setUrl('/');
    expect(parseInitialRoute()).toEqual({ view: 'none' });
  });

  it('ignores an unrecognized start_param and falls back', () => {
    setUrl('/?tgWebAppStartParam=foo&groupId=-100123');
    expect(parseInitialRoute()).toEqual({ view: 'dashboard', groupId: -100123 });
  });
});
