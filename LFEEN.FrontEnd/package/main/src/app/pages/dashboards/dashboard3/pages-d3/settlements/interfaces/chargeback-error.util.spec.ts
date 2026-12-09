import { chargebackErrorCode, resolveChargebackError } from './chargeback-error.util';

const httpError = (status: number, error: unknown) => ({ status, error });

describe('chargeback-error.util (BUG-1485)', () => {
  it('reads the code from errorCode, not code', () => {
    expect(chargebackErrorCode(httpError(409, { success: false, message: 'x', errorCode: 'CHARGEBACK_DUPLICATE' })))
      .toBe('CHARGEBACK_DUPLICATE');
  });

  it('maps every documented code to its own text and field', () => {
    const cases: [number, string, string | null, boolean, boolean][] = [
      [404, 'CHARGEBACK_NOT_FOUND', null, true, true],
      [404, 'CHARGEBACK_PAYMENT_NOT_FOUND', 'paymentNumber', false, false],
      [409, 'CHARGEBACK_DUPLICATE', 'reference', false, false],
      [409, 'CHARGEBACK_ALREADY_RESOLVED', null, true, false],
      [409, 'CHARGEBACK_CHANGED', null, true, false],
      [400, 'CHARGEBACK_AMOUNT_INVALID', 'amount', false, false],
      [400, 'CHARGEBACK_REFERENCE_REQUIRED', 'reference', false, false],
      [400, 'CHARGEBACK_PAYMENT_NOT_ELIGIBLE', 'paymentNumber', false, false],
      [400, 'CHARGEBACK_OUTCOME_INVALID', 'outcome', false, false],
      [400, 'CHARGEBACK_TEXT_TOO_LONG', null, false, false],
    ];
    for (const [status, code, field, reload, close] of cases) {
      const view = resolveChargebackError(httpError(status, { success: false, message: 'English text', errorCode: code }));
      expect(view).toEqual({ key: `d3.chargebacks.errors.${code}`, field: field as any, reload, close });
    }
  });

  it('never surfaces the English message', () => {
    const view = resolveChargebackError(httpError(400, { success: false, message: 'Amount must be positive' }));
    expect(view.key).toBe('d3.chargebacks.errors.validation');
  });

  it('treats a 404 without a code as a missing route, not a missing chargeback', () => {
    const view = resolveChargebackError(httpError(404, { success: false, message: 'Not found' }));
    expect(view.key).toBe('d3.chargebacks.errors.unexpected');
    expect(view.close).toBeFalse();
  });

  it('maps 403 to the permission text', () => {
    expect(resolveChargebackError(httpError(403, null)).key).toBe('d3.chargebacks.errors.forbidden');
  });
});
