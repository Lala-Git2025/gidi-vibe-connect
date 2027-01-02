import { describe, expect, it } from 'vitest';
import { SUPPORT_EMAIL, supportDetailLines, supportMailto } from './support';

describe('supportMailto', () => {
  const ios = {
    appVersion: '1.0.0',
    updateId: '99249840-502c-42ad-8b07-97b854a6a13e',
    platform: 'ios',
    osVersion: '18.2',
    device: 'iPhone 15',
    accountId: '26e02b34-5473-4172-9f19-8ee47e91f8b8',
  };

  it('addresses support and encodes every part', () => {
    const url = supportMailto(ios);
    expect(url.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true);
    // No raw spaces or line breaks anywhere: they are what broke the old link
    // in some mail apps.
    expect(url).not.toMatch(/[ \n]/);
    const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
    expect(params.get('subject')).toBe('Gidi Connect support');
    expect(params.get('body')).toContain('App: Gidi Connect 1.0.0 (update 99249840)');
  });

  it('leaves room for the message above the details', () => {
    const body = decodeURIComponent(supportMailto(ios).split('&body=')[1]);
    expect(body.startsWith('\n\n\n')).toBe(true);
  });

  it('describes the phone on each platform', () => {
    expect(supportDetailLines(ios)).toEqual([
      'App: Gidi Connect 1.0.0 (update 99249840)',
      'Phone: iPhone 15, iOS 18.2',
      'Account ID: 26e02b34-5473-4172-9f19-8ee47e91f8b8',
    ]);
    expect(
      supportDetailLines({ platform: 'android', osVersion: 34, device: 'SM-A546E', appVersion: '1.0.0' }),
    ).toEqual(['App: Gidi Connect 1.0.0', 'Phone: SM-A546E, Android (API 34)']);
  });

  it('copes with nothing known', () => {
    expect(supportDetailLines({ platform: 'android' })).toEqual([
      'App: Gidi Connect unknown version',
      'Phone: Android',
    ]);
  });
});
