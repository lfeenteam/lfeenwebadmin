import { daysInRange, isDay, riyadhToday, shiftDay, toTripDetail, toTripsPage } from './ride-trips-normalize';
import { fareHalalas, halalasToRiyals, riyalsToHalalas, ruleState, sortRules, toPricingRules } from './ride-pricing-normalize';

describe('Ride trips normalize (TAS-3596)', () => {
  it('works out Riyadh days (UTC+3) and ranges', () => {
    // 22:30 UTC on the 21st is already the 22nd in Riyadh.
    expect(riyadhToday(new Date('2026-12-21T22:30:00Z'))).toBe('2026-12-22');
    expect(riyadhToday(new Date('2026-12-21T20:59:00Z'))).toBe('2026-12-21');
    expect(isDay('2026-02-29')).toBeFalse();
    expect(isDay('2028-02-29')).toBeTrue();
    expect(isDay('22-12-2026')).toBeFalse();
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
    expect(daysInRange('2026-12-16', '2026-12-22')).toBe(7);
    expect(daysInRange('2026-12-22', '2026-12-22')).toBe(1);
  });

  it('reads a list page, filling what is missing', () => {
    const page = toTripsPage({
      items: [
        { tripId: 't1', statusKey: 'arriving', isLive: true, rider: { name: 'سارة' }, driver: null, fare: 25, plateNumber: 'ABC 123' },
        { statusKey: 'completed' }, // no id: dropped
      ],
      totalCount: 41,
      live: { total: 3, searching: 1, arriving: 2 },
    }, { pageNumber: 2, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.items[0].fareHalalas).toBe(2500);
    expect(page.items[0].driver).toBeNull();
    expect(page.pageNumber).toBe(2);
    expect(page.totalPages).toBe(3);
    expect(page.live).toEqual({ total: 3, requested: 0, searching: 1, assigned: 0, arriving: 2, arrived: 0, inProgress: 0 });
    expect(toTripsPage(null, { pageNumber: 1, pageSize: 20 }).items).toEqual([]);
  });

  it('reads a trip: snapshot spellings, events oldest first, rating, emergency flag', () => {
    const d = toTripDetail({
      trip: { statusKey: 'in_progress', pickup: { address: 'برج العليا' }, destination: { address: 'المطار' }, vehicle: { make: 'تويوتا', plate: 'ABC 123' }, driverLocation: { lat: 24.7, lng: 46.6 }, etaSeconds: 240 },
      rider: { userId: 'u1', name: 'سارة' },
      canEndForEmergency: true,
      events: [
        { from: 'requested', to: 'searching', occurredAtUtc: '2026-12-22T07:00:10Z' },
        { from: null, to: 'requested', occurredAtUtc: '2026-12-22T07:00:00Z' },
      ],
      offers: [{ status: 'declined', driver: { name: 'أحمد' } }],
      rating: { stars: 5, tags: ['safe_driving'] },
    }, 'trip-1');
    expect(d.trip.tripId).toBe('trip-1');
    expect(d.trip.pickupAddress).toBe('برج العليا');
    expect(d.trip.dropoffAddress).toBe('المطار');
    expect(d.trip.vehicle?.plateNumber).toBe('ABC 123');
    expect(d.trip.driverLocation).toEqual({ latitude: 24.7, longitude: 46.6, atUtc: null, heading: null });
    expect(d.events.map((e) => e.to)).toEqual(['requested', 'searching']);
    expect(d.canEndForEmergency).toBeTrue();
    expect(d.offers[0].offerId).toBe('offer-0');
    expect(d.rating?.stars).toBe(5);
    // The relay's real shape (TAS-3596 test trip): pickup / dropoff points and money.
    const real = toTripDetail({
      trip: {
        statusKey: 'arriving',
        pickup: { latitude: 24.7216, longitude: 46.6833, address: 'تجربة — حي 2' },
        dropoff: { latitude: 24.7536, longitude: 46.6553, address: 'تجربة — وجهة 2' },
        categoryKey: 'economy', categoryName: 'اقتصادي', fareHalalas: 2294, driverLocation: null,
      },
      money: { fareHalalas: 2294, fareExcludingVatHalalas: 1994, vatHalalas: 300, commissionHalalas: 299, driverNetHalalas: 1695, charged: false },
    }, 't');
    expect(real.trip.pickup).toEqual({ latitude: 24.7216, longitude: 46.6833, address: 'تجربة — حي 2' });
    expect(real.trip.dropoff?.address).toBe('تجربة — وجهة 2');
    expect(real.trip.pickupAddress).toBe('تجربة — حي 2');
    expect(real.money).toEqual({
      fareHalalas: 2294, fareExcludingVatHalalas: 1994, vatHalalas: 300, commissionHalalas: 299, driverNetHalalas: 1695,
      commissionRuleId: null, commissionRuleScopeKey: null, commissionRuleVersion: null, charged: false,
    });
    // TAS-3687: the commission rule fixed on the trip.
    const ruled = toTripDetail({
      money: { fareHalalas: 4000, commissionRuleId: 'r-1', commissionRuleScopeKey: 'zone_category', commissionRuleVersion: 1, charged: true },
    }, 't');
    expect(ruled.money).toEqual(jasmine.objectContaining({ commissionRuleId: 'r-1', commissionRuleScopeKey: 'zone_category', commissionRuleVersion: 1, charged: true }));
    // Only `true` allows the emergency end.
    expect(toTripDetail({ canEndForEmergency: 'yes' }, 'x').canEndForEmergency).toBeFalse();
  });

  it('BUG-5252: reads the relay\'s reason words when sent, and adds nothing when not', () => {
    const withText = toTripDetail({
      endReason: 'rider_unreachable', endReasonText: 'تعذّر التواصل مع الراكب',
      events: [{ to: 'cancelled', reason: 'rider_unreachable', reasonText: 'تعذّر التواصل مع الراكب' }],
    }, 't');
    expect(withText.endReason).toBe('rider_unreachable');
    expect(withText.endReasonText).toBe('تعذّر التواصل مع الراكب');
    expect(withText.events[0].reasonText).toBe('تعذّر التواصل مع الراكب');
    const without = toTripDetail({ endReason: 'changed_mind', events: [{ to: 'cancelled', reason: 'changed_mind' }] }, 't');
    expect('endReasonText' in without).toBeFalse();
    expect('reasonText' in without.events[0]).toBeFalse();
  });
});

describe('Ride pricing normalize (TAS-3596)', () => {
  const rule = { baseFareHalalas: 500, perKmHalalas: 150, perMinuteHalalas: 30, minimumFareHalalas: 1500 };

  it('prices a trip as max(minimum, base + km + minutes)', () => {
    expect(fareHalalas(rule, 10, 20)).toBe(2600); // 5 + 15 + 6
    expect(fareHalalas(rule, 2, 3)).toBe(1500); // 5 + 3 + 0.9 = 8.9 → minimum 15
    expect(fareHalalas(rule, -5, -5)).toBe(1500);
  });

  it('converts riyals typed by the admin to halalas', () => {
    expect(riyalsToHalalas('12.5')).toBe(1250);
    expect(riyalsToHalalas('12.50')).toBe(1250);
    expect(riyalsToHalalas('0')).toBe(0);
    expect(riyalsToHalalas('١٥٫٧٥')).toBe(1575); // Arabic digits
    expect(riyalsToHalalas('1.234')).toBeNull();
    expect(riyalsToHalalas('-1')).toBeNull();
    expect(riyalsToHalalas('abc')).toBeNull();
    expect(riyalsToHalalas('')).toBeNull();
    expect(halalasToRiyals(175)).toBe('1.75');
    expect(halalasToRiyals(null)).toBe('—');
  });

  it('reads versions (list or page) and tells their state', () => {
    const now = Date.parse('2026-12-22T10:00:00Z');
    const list = toPricingRules({ items: [
      { zoneCode: 'riyadh', categoryKey: 'economy', ...rule, effectiveFromUtc: '2027-01-01T00:00:00Z', isCurrent: false },
      { zoneCode: 'riyadh', categoryKey: 'economy', ...rule, effectiveFromUtc: '2026-12-01T00:00:00Z', isCurrent: true },
      { zoneCode: 'riyadh', categoryKey: 'economy', ...rule, effectiveFromUtc: '2026-11-01T00:00:00Z', isCurrent: false },
      { categoryKey: 'economy' }, // no zone: dropped
    ] });
    expect(list.length).toBe(3);
    expect(list.map((r) => ruleState(r, now))).toEqual(['scheduled', 'current', 'past']);
    expect(sortRules([...list].reverse()).map((r) => r.effectiveFromUtc)).toEqual(list.map((r) => r.effectiveFromUtc));
    expect(toPricingRules([{ zoneCode: 'jeddah', categoryKey: 'comfort' }]).length).toBe(1);
  });
});
