import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { isIbanMismatchError, isStaleStateError, resolveSettlementError, settlementErrorCode } from './settlement-error.util';

const translate = { instant: (key: string) => key } as unknown as TranslateService;
const refusal = (status: number, error: unknown) => new HttpErrorResponse({ status, error });
const key = (k: string) => `d3.settlements.errors.${k}`;

describe('settlement-error.util (BUG-4183)', () => {
  const statusConflicts = [
    'Payout is Completed — can only fail from Pending or Processing.',
    'Payout is Completed — can only hold from Pending, Processing or Failed.',
    'Payout is Pending — can only release a hold from OnHold.',
    'Payout is Completed — can only retry from Failed.',
    'حالة التسوية الحالية Completed — لا يمكن التنفيذ إلا من حالة Pending أو Processing.',
  ];

  it('maps PAYOUT_STATUS_CONFLICT to the stale text in any language, at 409 or 400', () => {
    for (const status of [409, 400]) {
      for (const message of statusConflicts) {
        const err = refusal(status, { success: false, message, errorCode: 'PAYOUT_STATUS_CONFLICT' });
        expect(resolveSettlementError(err, translate)).toBe(key('stale'));
        expect(isStaleStateError(err)).toBeTrue();
        expect(isIbanMismatchError(err)).toBeFalse();
      }
    }
  });

  it('maps PAYOUT_IBAN_MISMATCH (Arabic message, no "confirmedIban") to ibanMismatch, at 409 or 400', () => {
    for (const status of [409, 400]) {
      const err = refusal(status, { success: false, message: 'رقم الآيبان المؤكَّد لا يطابق الآيبان المسجّل.', errorCode: 'PAYOUT_IBAN_MISMATCH' });
      expect(resolveSettlementError(err, translate)).toBe(key('ibanMismatch'));
      expect(isIbanMismatchError(err)).toBeTrue();
      expect(isStaleStateError(err)).toBeFalse();
    }
  });

  it('reads the code case-insensitively, from code, or wrapped once under error', () => {
    expect(settlementErrorCode(refusal(409, { errorCode: 'payout_status_conflict' }))).toBe('PAYOUT_STATUS_CONFLICT');
    expect(settlementErrorCode(refusal(409, { code: 'PAYOUT_IBAN_MISMATCH' }))).toBe('PAYOUT_IBAN_MISMATCH');
    expect(settlementErrorCode(refusal(409, { error: { errorCode: 'PAYOUT_STATUS_CONFLICT' } }))).toBe('PAYOUT_STATUS_CONFLICT');
    expect(settlementErrorCode(refusal(409, null))).toBe('');
  });

  describe('unchanged behaviour for a core that still sends the generic CONFLICT code', () => {
    it('English confirmedIban 409 is still an IBAN mismatch', () => {
      const err = refusal(409, { message: 'confirmedIban does not match the IBAN on file.', errorCode: 'CONFLICT' });
      expect(isIbanMismatchError(err)).toBeTrue();
      expect(resolveSettlementError(err, translate)).toBe(key('ibanMismatch'));
    });

    it('English "can only execute from" 409 is still stale', () => {
      const err = refusal(409, { message: 'Payout is Completed — can only execute from Pending or Processing.', errorCode: 'CONFLICT' });
      expect(resolveSettlementError(err, translate)).toBe(key('stale'));
      expect(isStaleStateError(err)).toBeTrue();
    });

    it('an unrecognised 409 still shows the server text and still counts as stale', () => {
      const err = refusal(409, { message: 'Something else', errorCode: 'CONFLICT' });
      expect(resolveSettlementError(err, translate)).toBe('Something else');
      expect(isStaleStateError(err)).toBeTrue();
    });

    it('a 400 without a known code is not stale and keeps the server text', () => {
      const err = refusal(400, { message: 'TransferredAmount cannot exceed net amount.' });
      expect(isStaleStateError(err)).toBeFalse();
      expect(resolveSettlementError(err, translate)).toBe(key('amountExceeds'));
    });
  });

  it('keeps the existing code-based refusals ahead of the new codes', () => {
    expect(resolveSettlementError(refusal(400, { errorCode: 'RECEIPT_REQUIRED' }), translate)).toBe(key('receiptRequired'));
    expect(resolveSettlementError(refusal(400, { errorCode: 'RELEASE_HOLD_SAME_ADMIN_NOT_ALLOWED' }), translate)).toBe(key('releaseHoldSameAdmin'));
    const block = refusal(409, { errorCode: 'PAYOUT_NEEDS_RECALCULATION', message: 'تحتاج إعادة احتساب' });
    expect(resolveSettlementError(block, translate)).toBe('تحتاج إعادة احتساب');
    expect(isStaleStateError(block)).toBeFalse();
  });
});
