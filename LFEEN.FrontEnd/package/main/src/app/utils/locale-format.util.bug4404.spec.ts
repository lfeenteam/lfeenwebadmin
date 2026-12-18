import { formatAppAmount, formatSarAmount } from './locale-format.util';

/** BUG-4404: riyal amounts on the admin's money screens always show two decimals. */
describe('formatSarAmount (BUG-4404)', () => {
  it('pads fractional amounts to two decimals', () => {
    expect(formatSarAmount(717.5, 'ar')).toBe('717.50');
    expect(formatSarAmount(310.5, 'en')).toBe('310.50');
  });

  it('shows whole amounts and zero with .00 and thousands separators', () => {
    expect(formatSarAmount(1000, 'ar')).toBe('1,000.00');
    expect(formatSarAmount(1234.5, 'en')).toBe('1,234.50');
    expect(formatSarAmount(0, 'ar')).toBe('0.00');
  });

  it('rounds to two decimals and keeps Latin digits in Arabic', () => {
    expect(formatSarAmount(301.745, 'en')).toMatch(/^301\.7[45]$/);
    expect(formatSarAmount(80, 'ar')).toMatch(/^[0-9.,]+$/);
  });

  it('accepts numeric strings and returns "-" for missing values', () => {
    expect(formatSarAmount('573', 'ar')).toBe('573.00');
    expect(formatSarAmount(null, 'ar')).toBe('-');
    expect(formatSarAmount(undefined, 'en')).toBe('-');
  });

  it('leaves the default appAmount format unchanged (whole amounts without decimals)', () => {
    expect(formatAppAmount(12500, 'en')).toBe('12,500');
    expect(formatAppAmount(2750.5, 'en')).toBe('2,750.50');
  });
});
