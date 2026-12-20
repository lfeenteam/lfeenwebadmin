import { formatDecimal, formatInteger, formatMoney, formatRate } from './dashboard-format';

// BUG-3852: every money amount on the CEO dashboard shows exactly two decimals,
// so "337.50" / "80.00" sit next to "736.28" in the same shape.
describe('dashboard-format › formatMoney (BUG-3852)', () => {
  for (const lang of ['ar', 'en']) {
    describe(lang, () => {
      it('keeps trailing zeros', () => {
        expect(formatMoney(337.5, lang)).toBe('337.50');
        expect(formatMoney(80, lang)).toBe('80.00');
        expect(formatMoney(0, lang)).toBe('0.00');
        expect(formatMoney(12.5, lang)).toBe('12.50');
      });

      it('leaves two-decimal amounts unchanged', () => {
        expect(formatMoney(736.28, lang)).toBe('736.28');
        expect(formatMoney(656.28, lang)).toBe('656.28');
      });

      it('groups thousands and keeps two decimals on large amounts', () => {
        expect(formatMoney(98765432.1, lang)).toBe('98,765,432.10');
      });

      it('rounds more than two decimals to two', () => {
        expect(formatMoney(337.456, lang)).toBe('337.46');
      });

      it('handles negative amounts', () => {
        expect(formatMoney(-80, lang)).toMatch(/80\.00/);
      });
    });
  }

  it('does not change the other formatters', () => {
    expect(formatInteger(1234, 'en')).toBe('1,234');
    expect(formatDecimal(4, 'en')).toBe('4.0');
    expect(formatRate(12.34, 'en')).toBe('12.3%');
  });
});
