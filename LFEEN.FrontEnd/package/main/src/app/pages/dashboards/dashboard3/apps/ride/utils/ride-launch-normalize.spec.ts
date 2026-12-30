import { RIDE_PAYMENTS_ALL_ON } from '../interfaces/ride-launch.model';
import {
  RideLaunchShapeError, cardAvailableOf, cityFeaturesBody, effectiveFeatures, effectivePayments, hasOwnFeatures,
  isPaymentOpen, launchFlagBody, normalizeCityFeatures, normalizeLaunchFlags, zoneFlagRows,
} from './ride-launch-normalize';

describe('Ride launch & features readers (TAS-3726)', () => {
  describe('city features', () => {
    const rows = [
      { zoneCode: null, chatEnabled: true, shareEnabled: false, sosEnabled: true, updatedAtUtc: '2026-12-02T07:15:00Z', updatedBy: 'Super Admin' },
      { zoneCode: 'jeddah', chatEnabled: false, shareEnabled: true, sosEnabled: true },
    ];

    it('reads a bare array: the row without a zone is the platform row', () => {
      const f = normalizeCityFeatures(rows);
      expect(f.platform?.values).toEqual({ chat: true, share: false, sos: true });
      expect(f.platform?.updatedBy).toBe('Super Admin');
      expect(f.zones.map((z) => z.zoneCode)).toEqual(['jeddah']);
    });

    it('reads the { success, data } envelope and the { platform, zones } object', () => {
      expect(normalizeCityFeatures({ success: true, data: rows }).zones.length).toBe(1);
      const f = normalizeCityFeatures({ platform: rows[0], zones: [rows[1]] });
      expect(f.platform?.zoneCode).toBeNull();
      expect(f.zones[0].values.chat).toBeFalse();
    });

    it('no rows at all = everything on (the state before the feature)', () => {
      const f = normalizeCityFeatures([]);
      expect(effectiveFeatures(f, null)).toEqual({ chat: true, share: true, sos: true });
      expect(effectiveFeatures(f, 'riyadh')).toEqual({ chat: true, share: true, sos: true });
    });

    it('a zone row wins over the platform row as a whole; other zones follow the platform', () => {
      const f = normalizeCityFeatures(rows);
      expect(effectiveFeatures(f, 'jeddah')).toEqual({ chat: false, share: true, sos: true });
      expect(effectiveFeatures(f, 'riyadh')).toEqual({ chat: true, share: false, sos: true });
      expect(hasOwnFeatures(f, 'jeddah')).toBeTrue();
      expect(hasOwnFeatures(f, 'riyadh')).toBeFalse();
    });

    it('skips a row that names its zone only by id (it can not be matched to a city)', () => {
      const f = normalizeCityFeatures([{ zoneId: 'b4c1', chatEnabled: false, shareEnabled: true, sosEnabled: true }]);
      expect(f.platform).toBeNull();
      expect(f.zones).toEqual([]);
    });

    it('refuses an answer it can not read instead of guessing', () => {
      expect(() => normalizeCityFeatures('oops')).toThrowError(RideLaunchShapeError);
      expect(() => normalizeCityFeatures([{ foo: 1 }])).toThrowError(RideLaunchShapeError);
    });

    it('always sends all three values (a new zone row must not reset the others to on)', () => {
      expect(cityFeaturesBody('jeddah', { chat: false, share: false, sos: true }))
        .toEqual({ zoneCode: 'jeddah', chatEnabled: false, shareEnabled: false, sosEnabled: true });
      expect(cityFeaturesBody(null, { chat: true, share: true, sos: false })['zoneCode']).toBeNull();
    });
  });

  describe('launch flags (payment methods, BUG-5216)', () => {
    /** A row exactly as the relay answers it (RideLaunchFlagDto). */
    const row = (o: Record<string, unknown>) => ({
      flagId: 'id', zoneCode: null, categoryKey: null, paymentMethod: null, isEnabled: true, isPilot: false,
      updatedAtUtc: '2026-12-29T05:28:00Z', updatedBy: 'admin-key', ...o,
    });

    it('reads the relay\'s bare array (the row the test server sent, 29/12)', () => {
      const f = normalizeLaunchFlags([
        row({ zoneCode: 'riyadh', paymentMethod: 'cash', isEnabled: true }),
        row({ zoneCode: 'riyadh', categoryKey: 'comfort', isEnabled: true, isPilot: true }),
      ]);
      expect(f.rows.length).toBe(2);
      expect(f.rows[0]).toEqual(jasmine.objectContaining({ zoneCode: 'riyadh', categoryKey: null, paymentMethod: 'cash', isEnabled: true, updatedBy: 'admin-key' }));
      expect(f.rows[1].categoryKey).toBe('comfort');
    });

    it('no matching row = open (a Pilot never closes the platform by itself)', () => {
      expect(effectivePayments(normalizeLaunchFlags([]), 'riyadh')).toEqual(RIDE_PAYMENTS_ALL_ON);
    });

    it('a city row for one method closes only that method in that city', () => {
      const f = normalizeLaunchFlags([row({ zoneCode: 'jeddah', paymentMethod: 'card', isEnabled: false })]);
      expect(effectivePayments(f, 'jeddah')).toEqual({ cash: true, transfer: true, card: false });
      expect(effectivePayments(f, 'riyadh')).toEqual(RIDE_PAYMENTS_ALL_ON);
    });

    it('a platform row (no zone) applies to every city until the city has its own', () => {
      const f = normalizeLaunchFlags([
        row({ paymentMethod: 'transfer', isEnabled: false }),
        row({ zoneCode: 'dammam', paymentMethod: 'transfer', isEnabled: true }),
      ]);
      expect(isPaymentOpen(f.rows, 'riyadh', 'transfer')).toBeFalse();
      expect(isPaymentOpen(f.rows, 'dammam', 'transfer')).toBeTrue();
    });

    it('rows for one category do not decide the city as a whole', () => {
      const f = normalizeLaunchFlags([row({ zoneCode: 'riyadh', categoryKey: 'comfort', paymentMethod: 'card', isEnabled: false })]);
      expect(isPaymentOpen(f.rows, 'riyadh', 'card')).toBeTrue();
    });

    it('a tie of equally specific rows goes to closed (Ride\'s IsAllowed)', () => {
      // Zone-only and platform+method: both one scope set.
      const f = normalizeLaunchFlags([
        row({ zoneCode: 'abha', isEnabled: true }),
        row({ paymentMethod: 'cash', isEnabled: false }),
      ]);
      expect(isPaymentOpen(f.rows, 'abha', 'cash')).toBeFalse();
      expect(isPaymentOpen(f.rows, 'abha', 'card')).toBeTrue();
    });

    it('the city\'s own method row is the most specific: it opens a method a zone-only row closed', () => {
      const f = normalizeLaunchFlags([
        row({ zoneCode: 'abha', isEnabled: false }),
        row({ zoneCode: 'abha', paymentMethod: 'cash', isEnabled: true }),
      ]);
      expect(effectivePayments(f, 'abha')).toEqual({ cash: true, transfer: false, card: false });
    });

    it('skips a method this screen does not set (hostAccount) instead of failing', () => {
      const f = normalizeLaunchFlags([row({ zoneCode: 'riyadh', paymentMethod: 'hostAccount', isEnabled: false })]);
      expect(f.rows).toEqual([]);
    });

    it('the save body is the city-wide row for one method; isPilot is left out (kept as it is)', () => {
      expect(launchFlagBody('riyadh', 'card', false)).toEqual({ zoneCode: 'riyadh', categoryKey: null, paymentMethod: 'card', isEnabled: false });
    });

    it('the city\'s own rows give its last change; category rows are not the city\'s', () => {
      const f = normalizeLaunchFlags([
        row({ zoneCode: 'riyadh', paymentMethod: 'cash' }),
        row({ zoneCode: 'riyadh', categoryKey: 'comfort' }),
        row({ paymentMethod: 'card' }),
      ]);
      expect(zoneFlagRows(f, 'riyadh').length).toBe(1);
    });

    it('refuses an answer it can not read', () => {
      expect(() => normalizeLaunchFlags({ hello: 'world' })).toThrowError(RideLaunchShapeError);
      expect(() => normalizeLaunchFlags([{ zoneCode: 'x', colour: 'red' }])).toThrowError(RideLaunchShapeError);
    });

    it('reads whether cards can really be offered from payment-settings', () => {
      expect(cardAvailableOf({ cardGatewayConfigured: true, cardEffectivelyAvailable: false })).toBeFalse();
      expect(cardAvailableOf({ cardGatewayConfigured: true })).toBeTrue();
      expect(cardAvailableOf({})).toBeNull();
      expect(cardAvailableOf(null)).toBeNull();
    });
  });
});
