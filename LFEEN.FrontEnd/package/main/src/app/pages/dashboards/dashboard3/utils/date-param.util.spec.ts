import { isValidDayParam, readDayRangeParams } from './date-param.util';

describe('date-param.util (bookings ?checkIn= / ?checkOut=, BUG-5272)', () => {
  it('accepts a real yyyy-mm-dd day', () => {
    expect(isValidDayParam('2026-12-31')).toBeTrue();
    expect(isValidDayParam('2028-02-29')).toBeTrue(); // leap year
  });

  it('rejects impossible days, other formats, text and empty values', () => {
    for (const v of ['2026-13-45', '2026-02-30', '2027-02-29', '2026-12-1', '31-12-2026',
                     '2026-12-31T00:00:00Z', ' 2026-12-31', 'abc', 'xyz', '', null, undefined]) {
      expect(isValidDayParam(v)).withContext(String(v)).toBeFalse();
    }
  });

  it('drops an invalid check-in and keeps a valid check-out', () => {
    expect(readDayRangeParams('2026-13-45', '2026-12-20')).toEqual({ from: '', to: '2026-12-20' });
  });

  it('drops both when both are text', () => {
    expect(readDayRangeParams('abc', 'xyz')).toEqual({ from: '', to: '' });
  });

  it('swaps a reversed range', () => {
    expect(readDayRangeParams('2026-12-31', '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('keeps a valid range, a single day, the same day twice, and no dates as they are', () => {
    expect(readDayRangeParams('2026-12-01', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(readDayRangeParams('2026-12-30', null)).toEqual({ from: '2026-12-30', to: '' });
    expect(readDayRangeParams(null, '2026-12-30')).toEqual({ from: '', to: '2026-12-30' });
    expect(readDayRangeParams('2026-12-30', '2026-12-30')).toEqual({ from: '2026-12-30', to: '2026-12-30' });
    expect(readDayRangeParams(null, null)).toEqual({ from: '', to: '' });
  });
});
