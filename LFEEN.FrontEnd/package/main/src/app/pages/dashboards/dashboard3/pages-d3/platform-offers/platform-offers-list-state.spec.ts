import { convertToParamMap } from '@angular/router';
import { offersListKey, offersListParams, readOffersListState } from './platform-offers-list-state';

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
