import { normalizeTwoFactorMethods, twoFactorDeadline, twoFactorTokenExpiry } from './two-factor.model';

describe('two-factor model helpers (TAS-2362)', () => {
  describe('normalizeTwoFactorMethods', () => {
    it('keeps known methods in our casing and order', () => {
      expect(normalizeTwoFactorMethods(['recoverycode', 'EMAIL', 'authenticator'])).toEqual([
        'Authenticator',
        'Email',
        'RecoveryCode',
      ]);
    });

    it('drops unknown values and duplicates', () => {
      expect(normalizeTwoFactorMethods(['Email', 'Sms', 'email'])).toEqual(['Email']);
      expect(normalizeTwoFactorMethods(null)).toEqual([]);
    });
  });

  describe('twoFactorTokenExpiry', () => {
    const jwt = (payload: object) =>
      ['e30', btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'), 'sig'].join('.');

    it('reads exp from the token', () => {
      expect(twoFactorTokenExpiry(jwt({ exp: 1_800_000_000 }))?.getTime()).toBe(1_800_000_000_000);
    });

    it('counts the deadline from receipt using exp − iat, so a skewed local clock does not matter', () => {
      const token = jwt({ iat: 1_000, exp: 1_300 }); // 5 minutes, issued long ago by this clock
      expect(twoFactorDeadline(token, 50_000)).toBe(50_000 + 300_000);
    });

    it('falls back to exp when there is no iat', () => {
      expect(twoFactorDeadline(jwt({ exp: 2_000 }), 0)).toBe(2_000_000);
      expect(twoFactorDeadline('bad')).toBeNull();
    });

    it('returns null for anything it cannot read', () => {
      expect(twoFactorTokenExpiry('not-a-jwt')).toBeNull();
      expect(twoFactorTokenExpiry(jwt({ sub: 'x' }))).toBeNull();
      expect(twoFactorTokenExpiry(undefined)).toBeNull();
    });
  });
});
