import { AdminSearchItem } from '../interfaces/admin-search.model';
import { searchDestination } from './admin-search-destination';
import { cleanSearchQuery, highlightParts, normalizeSearchText, toLatinDigits } from './search-text.util';
import { displayMeta, displayStatus } from './admin-search-display';

const item = (ids: AdminSearchItem['ids'], kind?: string): AdminSearchItem => ({ title: 't', ids, kind });

describe('searchDestination (TAS-2999)', () => {
  it('opens each type on its own page, with the agreed ids', () => {
    expect(searchDestination('accounts', item({ accountId: 'a1' }))).toEqual({ commands: ['account-management', 'review', 'a1'] });
    expect(searchDestination('clients', item({ userId: 'u1' }))).toEqual({ commands: ['clients', 'u1'] });
    expect(searchDestination('properties', item({ buildingId: 12 }))).toEqual({ commands: ['build-review', '12'] });
    expect(searchDestination('units', item({ buildingId: 12, unitId: 34 }))).toEqual({ commands: ['unit-review', '12', '34'] });
    expect(searchDestination('bookings', item({ bookingId: 'b1', bookingNumber: 'BK-1' })))
      .toEqual({ commands: ['bookings'], queryParams: { booking: 'b1' } });
    expect(searchDestination('cancellationRefunds', item({ bookingNumber: 'BK-1' })))
      .toEqual({ commands: ['cancellation-refunds'], queryParams: { bookingNumber: 'BK-1' } });
    expect(searchDestination('contactUsMessages', item({ messageId: 'm1' })))
      .toEqual({ commands: ['contact-us'], queryParams: { id: 'm1' } });
    expect(searchDestination('agreements', item({ agreementId: 5 }))).toEqual({ commands: ['agreements', '5'] });
    expect(searchDestination('platformOffers', item({ offerId: 7 }))).toEqual({ commands: ['platform-offers', '7'] });
    expect(searchDestination('settlements', item({ settlementId: 's1' })))
      .toEqual({ commands: ['settlements'], queryParams: { settlementId: 's1' } });
    expect(searchDestination('employees', item({ employeeId: 'e1' })))
      .toEqual({ commands: ['team-management'], queryParams: { tab: 'employees', employeeId: 'e1' } });
  });

  it('opens a host complaint on its page and a client complaint in the complaints chat', () => {
    expect(searchDestination('complaints', item({ complaintId: 'c1' }, 'Host')))
      .toEqual({ commands: ['complaints', 'c1'], queryParams: { tab: 'hosts' } });
    expect(searchDestination('complaints', item({ complaintId: 'c2' }, 'Client')))
      .toEqual({ commands: ['complaints'], queryParams: { openTicket: 'c2', type: 'customer' } });
  });

  it('tells discount codes and subscription requests apart by kind', () => {
    expect(searchDestination('discountCodes', item({ codeId: 3 }, 'DiscountCode')))
      .toEqual({ commands: ['subscriptions', 'discount-codes'], queryParams: { id: '3' } });
    expect(searchDestination('discountCodes', item({ requestId: 'r1' }, 'SubscriptionRequest')))
      .toEqual({ commands: ['subscriptions', 'requests'], queryParams: { id: 'r1' } });
  });

  it('returns null when a required id is missing, so the result is left out', () => {
    expect(searchDestination('accounts', item({}))).toBeNull();
    expect(searchDestination('units', item({ unitId: 34 }))).toBeNull();
    expect(searchDestination('units', item({ buildingId: 12 }))).toBeNull();
    expect(searchDestination('bookings', item({ bookingNumber: 'BK-1' }))).toBeNull();
    expect(searchDestination('clients', item({ userId: '  ' }))).toBeNull();
  });
});

describe('search text normalization', () => {
  it('folds Arabic letter variants and tashkeel', () => {
    expect(normalizeSearchText('أحمد')).toBe(normalizeSearchText('احمد'));
    expect(normalizeSearchText('إيمان')).toBe('ايمان');
    expect(normalizeSearchText('مُحَمَّد')).toBe('محمد');
    expect(normalizeSearchText('فاطمة')).toBe(normalizeSearchText('فاطمه'));
    expect(normalizeSearchText('مصطفى')).toBe(normalizeSearchText('مصطفي'));
  });

  it('reads Arabic-Indic and Persian digits as Latin', () => {
    expect(toLatinDigits('٠٥٠١٢٣٤٥٦٧')).toBe('0501234567');
    expect(toLatinDigits('۰۵۰')).toBe('050');
  });

  it('ignores case and extra spaces', () => {
    expect(normalizeSearchText('  Booking   LIST ')).toBe('booking list');
  });
});

describe('highlightParts', () => {
  it('maps a loose match back onto the original text', () => {
    expect(highlightParts('أحمد علي', 'احمد')).toEqual([{ text: 'أحمد', hit: true }, { text: ' علي', hit: false }]);
    expect(highlightParts('Booking BK-100', 'bk-1')).toEqual([{ text: 'Booking ', hit: false }, { text: 'BK-1', hit: true }, { text: '00', hit: false }]);
    expect(highlightParts('مُحَمَّد', 'محمد')).toEqual([{ text: 'مُحَمَّد', hit: true }]);
  });

  it('leaves the text whole when nothing matches', () => {
    expect(highlightParts('سارة', 'xyz')).toEqual([{ text: 'سارة', hit: false }]);
  });
});

describe('cleanSearchQuery (TAS-2999)', () => {
  it('drops what the database would match everything with: emoji, RLM / ZWJ, tatweel', () => {
    expect(cleanSearchQuery('😀')).toBe('');
    expect(cleanSearchQuery('🙂🙂')).toBe('');
    expect(cleanSearchQuery('\u200F\u200F')).toBe('');
    expect(cleanSearchQuery('ـ')).toBe('');
    expect(cleanSearchQuery('👍🏽')).toBe('');
  });

  it('keeps the searchable text around them, with Latin digits', () => {
    expect(cleanSearchQuery('\u200Fأحمد علي\u200F')).toBe('أحمد علي');
    expect(cleanSearchQuery(' ٠٥٠١٢٣  ')).toBe('050123');
    expect(cleanSearchQuery('BK-100 😀')).toBe('BK-100');
  });
});

describe('result display helpers', () => {
  it('hides a status the subtitle already shows', () => {
    expect(displayStatus({ status: 'مكتمل', subtitle: 'تسوية · مكتمل' })).toBeNull();
    expect(displayStatus({ status: 'مؤكد', subtitle: 'جناح' })).toBe('مؤكد');
    expect(displayStatus({ status: '  ', subtitle: 'x' })).toBeNull();
  });

  it('formats an ISO date and leaves other text alone', () => {
    expect(displayMeta('2026-12-02', 'en')).toBe('December 2, 2026');
    expect(displayMeta('2026-12-02T00:00:00', 'en')).toContain('2026');
    expect(displayMeta('800 ر.س', 'ar')).toBe('800 ر.س');
    expect(displayMeta(null, 'ar')).toBeNull();
  });
});

describe('searchDestination: Lfeen Ride (TAS-3677)', () => {
  it('opens a trip on the Ride trips page and a captain on their review page', () => {
    expect(searchDestination('rideTrips', item({ tripId: 'abc-1' })))
      .toEqual({ commands: ['ride', 'trips'], queryParams: { tripId: 'abc-1' } });
    expect(searchDestination('rideDrivers', item({ driverId: 'd-7' }))).toEqual({ commands: ['ride', 'captains', 'd-7'] });
  });

  it('leaves out a Ride result whose id did not come back', () => {
    expect(searchDestination('rideTrips', item({}))).toBeNull();
    expect(searchDestination('rideDrivers', item({ driverId: '' }))).toBeNull();
  });
});
