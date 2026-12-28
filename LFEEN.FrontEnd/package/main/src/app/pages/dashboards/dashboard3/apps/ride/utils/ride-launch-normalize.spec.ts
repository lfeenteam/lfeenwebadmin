import { RIDE_PAYMENTS_ALL_ON } from '../interfaces/ride-launch.model';
import {
  RideLaunchShapeError, cityFeaturesBody, effectiveFeatures, effectivePayments, hasOwnFeatures, launchFlagsBodies,
  normalizeCityFeatures, normalizeLaunchFlags,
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

  describe('launch flags (payment methods)', () => {
    it('one boolean field per method', () => {
      const f = normalizeLaunchFlags({ items: [{ zoneCode: 'jeddah', cashEnabled: true, bankTransferEnabled: false, cardEnabled: true }], cardAvailable: false });
      expect(f.methods).toEqual(['cash', 'transfer', 'card']);
      expect(effectivePayments(f, 'jeddah')).toEqual({ cash: true, transfer: false, card: true });
      expect(effectivePayments(f, 'riyadh')).toEqual(RIDE_PAYMENTS_ALL_ON);
      expect(f.cardAvailable).toBeFalse();
      expect(launchFlagsBodies(f.shape, 'jeddah', { cash: true, transfer: true, card: false }, 'card'))
        .toEqual([{ zoneCode: 'jeddah', cashEnabled: true, bankTransferEnabled: true, cardEnabled: false }]);
    });

    it('does not read cardAvailable as a method switch', () => {
      const f = normalizeLaunchFlags([{ zoneCode: 'riyadh', cardAvailable: true, allowCash: true, allowCard: false }]);
      expect(f.methods).toEqual(['cash', 'card']);
      expect(effectivePayments(f, 'riyadh').card).toBeFalse();
      expect(f.cardAvailable).toBeTrue();
    });

    it('an array of allowed method names', () => {
      const f = normalizeLaunchFlags([{ zoneCode: 'dammam', allowedPaymentMethods: ['Cash', 'Card'] }]);
      expect(effectivePayments(f, 'dammam')).toEqual({ cash: true, transfer: false, card: true });
      expect(launchFlagsBodies(f.shape, 'dammam', { cash: true, transfer: true, card: true }, 'transfer'))
        .toEqual([{ zoneCode: 'dammam', allowedPaymentMethods: ['Cash', 'BankTransfer', 'Card'] }]);
    });

    it('one row per (zone, flag) with an enabled value; a save sends only the changed flag', () => {
      const f = normalizeLaunchFlags([
        { zoneCode: 'abha', key: 'payment.cash', enabled: true },
        { zoneCode: 'abha', key: 'payment.card', enabled: false },
      ]);
      expect(f.methods).toEqual(['cash', 'card']);
      expect(effectivePayments(f, 'abha')).toEqual({ cash: true, transfer: true, card: false });
      expect(launchFlagsBodies(f.shape, 'abha', { cash: true, transfer: true, card: true }, 'card'))
        .toEqual([{ zoneCode: 'abha', key: 'payment.card', enabled: true }]);
    });

    it('no rows yet: all three methods, all on', () => {
      const f = normalizeLaunchFlags([]);
      expect(f.methods).toEqual(['cash', 'transfer', 'card']);
      expect(effectivePayments(f, 'any')).toEqual(RIDE_PAYMENTS_ALL_ON);
    });

    it('refuses an answer it can not read', () => {
      expect(() => normalizeLaunchFlags({ hello: 'world' })).toThrowError(RideLaunchShapeError);
      expect(() => normalizeLaunchFlags([{ zoneCode: 'x', colour: 'red' }])).toThrowError(RideLaunchShapeError);
    });
  });
});
