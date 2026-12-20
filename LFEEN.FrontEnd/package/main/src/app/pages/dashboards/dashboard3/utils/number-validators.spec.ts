import { FormControl } from '@angular/forms';
import { hasAtMostDecimals, maxDecimalsValidator } from './number-validators';

describe('number-validators decimals (BUG-3794)', () => {
  it('accepts values within the allowed places', () => {
    expect(hasAtMostDecimals(1, 2)).toBeTrue();
    expect(hasAtMostDecimals(1.1, 2)).toBeTrue();
    expect(hasAtMostDecimals(1.13, 2)).toBeTrue();
    expect(hasAtMostDecimals(0.01, 2)).toBeTrue();
    expect(hasAtMostDecimals(100, 2)).toBeTrue();
    expect(hasAtMostDecimals(0.1 + 0.2, 2)).toBeTrue(); // 0.30000000000000004
  });

  it('rejects values with more places', () => {
    expect(hasAtMostDecimals(1.125, 2)).toBeFalse();
    expect(hasAtMostDecimals(0.004, 2)).toBeFalse();
    expect(hasAtMostDecimals(10.555, 2)).toBeFalse();
    expect(hasAtMostDecimals(55.123456, 2)).toBeFalse();
    expect(hasAtMostDecimals(1e-7, 2)).toBeFalse();
    expect(hasAtMostDecimals(NaN, 2)).toBeFalse();
  });

  it('turns a percent with ≤ 2 places into a clean 4-place rate', () => {
    expect(+(1.13 / 100).toFixed(4)).toBe(0.0113);
    expect(+(0.01 / 100).toFixed(4)).toBe(0.0001);
    expect(+(2.5 / 100).toFixed(4)).toBe(0.025);
  });

  it('maxDecimalsValidator flags only too many places', () => {
    const v = maxDecimalsValidator(2);
    expect(v(new FormControl(null))).toBeNull();
    expect(v(new FormControl(''))).toBeNull();
    expect(v(new FormControl(12.55))).toBeNull();
    expect(v(new FormControl(12.555))).toEqual({ maxDecimals: { places: 2 } });
  });
});
