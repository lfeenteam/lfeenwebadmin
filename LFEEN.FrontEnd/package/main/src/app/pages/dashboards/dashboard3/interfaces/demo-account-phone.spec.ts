import { normalizePhoneInput, SAUDI_MOBILE_PATTERN } from './demo-account.model';

const isValid = (raw: string) => SAUDI_MOBILE_PATTERN.test(normalizePhoneInput(raw));

describe('demo accounts contact phone (BUG-4408)', () => {
  it('keeps the formats that already worked', () => {
    expect(normalizePhoneInput('0501234567')).toBe('0501234567');
    expect(normalizePhoneInput('+966501234567')).toBe('+966501234567');
    expect(normalizePhoneInput('+966 50 123 4567')).toBe('+966501234567');
    expect(normalizePhoneInput('050-123-4567')).toBe('0501234567');
    expect(normalizePhoneInput(null)).toBe('');
    expect(normalizePhoneInput(undefined)).toBe('');
    expect(normalizePhoneInput('   ')).toBe('');
  });

  it('maps Arabic-Indic and Persian digits', () => {
    expect(normalizePhoneInput('٠٥٠١٢٣٤٥٦٧')).toBe('0501234567');
    expect(normalizePhoneInput('۰۵۰۱۲۳۴۵۶۷')).toBe('0501234567');
    expect(normalizePhoneInput('+٩٦٦ ٥٠ ١٢٣ ٤٥٦٧')).toBe('+966501234567');
  });

  it('strips brackets and dots', () => {
    expect(normalizePhoneInput('(050) 123 4567')).toBe('0501234567');
    expect(normalizePhoneInput('050.123.4567')).toBe('0501234567');
  });

  it('strips invisible direction marks from pasted numbers', () => {
    expect(normalizePhoneInput('\u2068+966 50 123 4567\u2069')).toBe('+966501234567'); // WhatsApp
    expect(normalizePhoneInput('\u200F0501234567')).toBe('0501234567');
    expect(normalizePhoneInput('\u200E050\u202A1234567\u202C')).toBe('0501234567');
    expect(normalizePhoneInput('\u061C\uFEFF0501234567')).toBe('0501234567');
  });

  it('accepts every reported format as a Saudi mobile', () => {
    ['٠٥٠١٢٣٤٥٦٧', '(050) 123 4567', '\u2068+966 50 123 4567\u2069', '\u200F0501234567']
      .forEach(raw => expect(isValid(raw)).withContext(raw).toBeTrue());
  });

  it('still rejects numbers that are not Saudi mobiles', () => {
    ['0401234567', '052123456', '05012345678', '+96650123456', '966501234567', '05O1234567', 'abc']
      .forEach(raw => expect(isValid(raw)).withContext(raw).toBeFalse());
    // 052 is not an allowed prefix in this form's rule — Arabic digits must not bypass it.
    expect(isValid('٠٥٢١٢٣٤٥٦٧')).toBeFalse();
  });
});
