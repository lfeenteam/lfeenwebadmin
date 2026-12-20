import { nameInitials, userInitials } from './user-initials.util';

describe('user-initials.util (BUG-3960)', () => {
  it('takes the first letter of the first two words, split on whitespace', () => {
    expect(nameInitials('حسن مغفوري')).toBe('حم');
    expect(nameInitials('عبدالرحمن محمد')).toBe('عم');
    expect(nameInitials('اسماء سمير')).toBe('اس');
    expect(nameInitials('خالد شهاب أيمن آل صقر')).toBe('خش');
    expect(nameInitials('Super Admin')).toBe('SA');
    expect(nameInitials('  Super   Admin  ')).toBe('SA');
  });

  it('never splits an emoji into a broken half', () => {
    expect(nameInitials('🏨🌙 فندق النجوم')).toBe('فا');
    expect(nameInitials('فندق 🌙النجوم')).toBe('فا');
    expect(nameInitials('👨‍👩‍👧 Family Inn')).toBe('FI');
    expect(nameInitials('🏨🌙 فندق النجوم')).not.toContain('�');
  });

  it('skips digits and symbols', () => {
    expect(nameInitials('حساب تجريبي 2')).toBe('حت');
    expect(nameInitials('حساب ٣ تجريبي')).toBe('حت');
    expect(nameInitials('(Lfeen) Hotel')).toBe('LH');
  });

  it('keeps each screen\'s one-word length, fallback and case', () => {
    expect(nameInitials('Ahmed')).toBe('AH');
    expect(nameInitials('Ahmed', { singleWord: 1 })).toBe('A');
    expect(nameInitials('ahmed ali', { upper: false })).toBe('aa');
    expect(nameInitials('')).toBe('—');
    expect(nameInitials(null, { fallback: '-' })).toBe('-');
    expect(nameInitials('🏨🌙', { fallback: '?' })).toBe('?');
    expect(nameInitials('   ', { fallback: '' })).toBe('');
  });

  it('userInitials keeps the header behaviour', () => {
    expect(userInitials('Super Admin')).toBe('SA');
    expect(userInitials('Admin')).toBe('A');
    expect(userInitials(undefined)).toBe('?');
  });
});
