import { convertToParamMap } from '@angular/router';
import {
  discountRangeError,
  discountValueError,
  offersListKey,
  offersListParams,
  readOffersListState,
} from './platform-offers-list-state';

const read = (q: Record<string, string>) => readOffersListState(convertToParamMap(q));

describe('offers list URL state (BUG-4081)', () => {
  it('an address without filters is the default list', () => {
    expect(read({})).toEqual({ status: '', trigger: '', search: '', min: undefined, max: undefined, page: 1 });
  });

  it('reads the filters from the bug report', () => {
    const s = read({ status: 'expired', trigger: 'Coupon', search: 'عرض' });
    expect(s.status).toBe('expired');
    expect(s.trigger).toBe('Coupon');
    expect(s.search).toBe('عرض');
  });

  it('round-trips through the URL', () => {
    const s = read({ status: 'scheduled', trigger: 'Automatic', search: 'صيف', min: '5', max: '50', page: '3' });
    const back = read(
      Object.fromEntries(Object.entries(offersListParams(s)).filter(([, v]) => v !== null).map(([k, v]) => [k, String(v)])),
    );
    expect(back).toEqual(s);
    expect(offersListKey(back)).toBe(offersListKey(s));
  });

  it('cuts a hand-edited search to what the API accepts (BUG-3872)', () => {
    expect(read({ search: 'ب'.repeat(150) }).search).toBe('ب'.repeat(100));
    expect(read({ search: 'ب'.repeat(100) }).search).toBe('ب'.repeat(100));
  });

  it('drops values the list does not know', () => {
    const s = read({ status: 'deleted', trigger: 'coupon', min: 'abc', max: '', page: '-2' });
    expect(s).toEqual({ status: '', trigger: '', search: '', min: undefined, max: undefined, page: 1 });
    expect(read({ page: '1.5' }).page).toBe(1);
    expect(read({ page: '0' }).page).toBe(1);
  });

  it('keeps empty values out of the URL', () => {
    expect(offersListParams({ status: '', trigger: '', search: '   ', page: 1 })).toEqual({
      status: null, trigger: null, search: null, min: null, max: null, page: null,
    });
  });

  it('a discount of 0 is a real filter', () => {
    expect(read({ min: '0' }).min).toBe(0);
    expect(offersListParams({ status: '', trigger: '', search: '', min: 0, page: 1 })['min']).toBe(0);
  });

  it('the key ignores search padding and a null discount (from an emptied input)', () => {
    const base = { status: 'active', trigger: '' as const, search: 'x', page: 1 };
    expect(offersListKey({ ...base, search: '  x ' })).toBe(offersListKey(base));
    expect(offersListKey({ ...base, min: null as unknown as number })).toBe(offersListKey(base));
  });
});

describe('discount range check (BUG-3966)', () => {
  it('accepts empty sides, zero, a normal range and an equal range', () => {
    expect(discountRangeError(undefined, undefined)).toBeNull();
    expect(discountRangeError(null, null)).toBeNull();
    expect(discountRangeError(0, undefined)).toBeNull();
    expect(discountRangeError(10, 50)).toBeNull();
    expect(discountRangeError(25, 25)).toBeNull();
    expect(discountRangeError(undefined, 10)).toBeNull();
    expect(discountRangeError(9999999999999998, undefined)).toBeNull();
  });

  it('rejects min > max (the 50 / 10 from the report)', () => {
    expect(discountRangeError(50, 10)).toBe('minGtMax');
  });

  it('rejects negative values on either side', () => {
    expect(discountRangeError(-5, undefined)).toBe('negative');
    expect(discountRangeError(undefined, -1)).toBe('negative');
    expect(discountValueError(-0.01)).toBe('negative');
  });

  it('rejects values the API cannot hold (10^16 and above, Infinity)', () => {
    expect(discountRangeError(10000000000000000, undefined)).toBe('tooLarge');
    expect(discountRangeError(99999999999999999999, undefined)).toBe('tooLarge');
    expect(discountRangeError(undefined, 1e20)).toBe('tooLarge');
    // 9999999999999999.99 is 10^16 as a JS number, so it is rejected too.
    expect(discountRangeError(9999999999999999.99, undefined)).toBe('tooLarge');
    expect(discountValueError(Infinity)).toBe('tooLarge');
  });

  it('reports a bad value before the order of the range', () => {
    expect(discountRangeError(1e20, 5)).toBe('tooLarge');
    expect(discountRangeError(5, -1)).toBe('negative');
  });
});
