import { normalizeSearchText } from './search-text.util';

/** The list pages filter with `normalizeSearchText(row).includes(normalizeSearchText(query))`. */
const matches = (row: string, query: string) => {
  const q = normalizeSearchText(query);
  return !!q && normalizeSearchText(row).includes(q);
};

describe('normalizeSearchText (client-side list search)', () => {
  const settlement = 'لف لفين PAY-20261210-C4234AC7 TRX-998877';

  it('BUG-3888: Arabic-Indic digits find a settlement reference typed in Latin digits', () => {
    expect(matches(settlement, 'C4234')).toBeTrue();
    expect(matches(settlement, 'C٤٢٣٤')).toBeTrue();
    expect(matches(settlement, 'c٤٢٣٤')).toBeTrue();
  });

  it('BUG-3888: Persian digits are read the same way', () => {
    expect(matches(settlement, 'C۴۲۳۴')).toBeTrue();
    expect(matches(settlement, '۹۹۸۸۷۷')).toBeTrue();
  });

  it('keeps the old behaviour for Latin text, case and surrounding spaces', () => {
    expect(matches(settlement, '  pay-20261210  ')).toBeTrue();
    expect(matches(settlement, 'trx-998877')).toBeTrue();
    expect(matches(settlement, 'لفين')).toBeTrue();
  });

  it('still rejects references that are not there', () => {
    expect(matches(settlement, 'C٤٢٣٥')).toBeFalse();
    expect(matches(settlement, 'C9999')).toBeFalse();
  });

  it('folds hamza forms so an account name is found however it is typed', () => {
    expect(matches('مؤسسة أحمد للإيجار', 'احمد')).toBeTrue();
    expect(matches('مؤسسة أحمد للإيجار', 'مؤسسه')).toBeTrue();
  });

  it('an empty or blank query matches nothing (the pages then show every row)', () => {
    expect(normalizeSearchText('   ')).toBe('');
    expect(normalizeSearchText(null)).toBe('');
  });
});
