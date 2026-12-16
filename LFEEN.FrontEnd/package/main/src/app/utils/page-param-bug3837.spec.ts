import { HttpErrorResponse } from '@angular/common/http';
import { MAX_PAGE_NUMBER, readPageParam } from './pagination.util';
import { isServerResponseError } from '../pages/dashboards/dashboard3/utils/transport-error.util';

/**
 * BUG-3837: ?page=999999 on bookings / demo accounts went to the API as is, came back
 * 400 "The page number must not exceed 100,000.", and Retry re-sent the same number.
 */
describe('BUG-3837 — ?page= from the URL', () => {
  describe('readPageParam', () => {
    it('keeps a normal page', () => {
      expect(readPageParam('1')).toBe(1);
      expect(readPageParam('7')).toBe(7);
      expect(readPageParam('1000')).toBe(1000); // past the last page: the list steps back itself
    });

    it('caps anything above the API limit at the limit', () => {
      expect(MAX_PAGE_NUMBER).toBe(100_000);
      expect(readPageParam('100000')).toBe(100_000);
      expect(readPageParam('100001')).toBe(100_000);
      expect(readPageParam('999999')).toBe(100_000);
      expect(readPageParam('1e20')).toBe(100_000);
    });

    it('falls back to page 1 for a missing or invalid value', () => {
      for (const raw of [null, undefined, '', '0', '-3', '2.5', 'abc', 'Infinity', 'NaN']) {
        expect(readPageParam(raw)).withContext(String(raw)).toBe(1);
      }
    });
  });

  describe('isServerResponseError', () => {
    const err = (status: number) => new HttpErrorResponse({ status });

    it('is false when the server was not reached', () => {
      expect(isServerResponseError(err(0))).toBeFalse();
      expect(isServerResponseError(err(408))).toBeFalse();
      expect(isServerResponseError(new Error('x'))).toBeFalse();
    });

    it('is true when the server answered with an error', () => {
      for (const status of [400, 404, 422, 500, 503]) {
        expect(isServerResponseError(err(status))).withContext(String(status)).toBeTrue();
      }
    });
  });
});
