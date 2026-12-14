import { normalizeOptionDigit } from './call-script-dialog.component';

describe('normalizeOptionDigit (BUG-4032)', () => {
  it('turns Arabic-Indic and Persian digits into 0-9', () => {
    expect(normalizeOptionDigit('١')).toBe('1');
    expect(normalizeOptionDigit('٠')).toBe('0');
    expect(normalizeOptionDigit('۹')).toBe('9');
  });

  it('keeps Latin digits, * and # as they are, trimmed', () => {
    expect(normalizeOptionDigit(' 5 ')).toBe('5');
    expect(normalizeOptionDigit('*')).toBe('*');
    expect(normalizeOptionDigit('#')).toBe('#');
  });

  it('leaves anything else for the validator to refuse', () => {
    expect(normalizeOptionDigit('a')).toBe('a');
    expect(normalizeOptionDigit('')).toBe('');
    expect(normalizeOptionDigit(null)).toBe('');
  });

  it('«١» and «1» are the same key, so the duplicate check catches them', () => {
    expect(normalizeOptionDigit('١')).toBe(normalizeOptionDigit('1'));
  });
});
