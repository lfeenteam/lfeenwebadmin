import { parseNumericText, sanitizeNumericText, toLatinDigits } from './digits.util';

describe('digits.util (BUG-2958)', () => {
  it('maps Arabic-Indic and Persian digits to 0-9', () => {
    expect(toLatinDigits('١٤')).toBe('14');
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(toLatinDigits('۱۵۰')).toBe('150');
    expect(toLatinDigits('a١b')).toBe('a1b');
    expect(toLatinDigits(null)).toBe('');
  });

  it('keeps digits only for whole numbers', () => {
    expect(sanitizeNumericText('١٤')).toBe('14');
    expect(sanitizeNumericText(' 1,500 ')).toBe('1500');
    expect(sanitizeNumericText('١٥٫٥')).toBe('155');
    expect(sanitizeNumericText('-3e2')).toBe('32');
    expect(sanitizeNumericText('abc')).toBe('');
  });

  it('keeps the first decimal mark in decimal mode', () => {
    expect(sanitizeNumericText('١٥٠', true)).toBe('150');
    expect(sanitizeNumericText('١٢٫٥', true)).toBe('12.5');
    expect(sanitizeNumericText('1.2.3', true)).toBe('1.23');
    expect(sanitizeNumericText('١٬٠٠٠٫٧٥', true)).toBe('1000.75');
  });

  it('parses the sanitized text to a number or null', () => {
    expect(parseNumericText('')).toBeNull();
    expect(parseNumericText('.')).toBeNull();
    expect(parseNumericText('14')).toBe(14);
    expect(parseNumericText('12.')).toBe(12);
    expect(parseNumericText('.5')).toBe(0.5);
  });
});
