import { AMOUNT_SLOT, splitAtAmount } from './amount-sentence.util';

describe('splitAtAmount (riyal symbol inside a translated sentence)', () => {
  it('splits around the amount', () => {
    expect(splitAtAmount(`المستحق: ${AMOUNT_SLOT} . لن يحاول`)).toEqual({ before: 'المستحق: ', after: '. لن يحاول', hasAmount: true });
  });

  it('drops the space the empty currency leaves before closing punctuation', () => {
    expect(splitAtAmount(`المستحق (${AMOUNT_SLOT} )`)).toEqual({ before: 'المستحق (', after: ')', hasAmount: true });
    expect(splitAtAmount(`due ${AMOUNT_SLOT} `)).toEqual({ before: 'due ', after: '', hasAmount: true });
  });

  it('keeps the space before a following word', () => {
    expect(splitAtAmount(`${AMOUNT_SLOT} to the guest`).after).toBe(' to the guest');
  });

  it('a sentence without an amount is returned whole', () => {
    expect(splitAtAmount('المبلغ مطلوب')).toEqual({ before: 'المبلغ مطلوب', after: '', hasAmount: false });
  });
});
