import { TranslateService } from '@ngx-translate/core';
import { resolveWalletError, walletErrorCode } from './wallet-error.util';

const httpError = (status: number, error: unknown) => ({ status, error });
// Returns the key itself, so each case asserts which translation was chosen.
const translate = { instant: (key: string) => key } as unknown as TranslateService;
const key = (k: string) => `d3.wallet.errors.${k}`;

describe('wallet-error.util (BUG-3667)', () => {
  it('maps the approval codes whether they come as 400 or 409', () => {
    const cases: [number, string, string][] = [
      [400, 'WALLET_ADJUSTMENT_APPROVAL_ALREADY_DECIDED', 'alreadyDecided'],
      [409, 'WALLET_ADJUSTMENT_APPROVAL_ALREADY_DECIDED', 'alreadyDecided'],
      [409, 'WALLET_ADJUSTMENT_APPROVAL_IN_PROGRESS', 'inProgress'],
      [400, 'WALLET_ADJUSTMENT_APPROVAL_IN_PROGRESS', 'inProgress'],
      [400, 'WALLET_ADJUSTMENT_APPROVAL_IDENTITY_REQUIRED', 'identityRequired'],
    ];
    for (const [status, code, expected] of cases) {
      const err = httpError(status, { success: false, message: 'English text', errorCode: code });
      expect(resolveWalletError(err, translate)).withContext(`${status} ${code}`).toBe(key(expected));
    }
  });

  it('reads the code from errors[] too', () => {
    const err = httpError(400, { errors: [{ code: 'WALLET_ADJUSTMENT_APPROVAL_ALREADY_DECIDED', message: 'This request is already Approved.' }] });
    expect(walletErrorCode(err)).toBe('WALLET_ADJUSTMENT_APPROVAL_ALREADY_DECIDED');
    expect(resolveWalletError(err, translate)).toBe(key('alreadyDecided'));
  });

  it('maps the core messages when the code is missing', () => {
    expect(resolveWalletError(httpError(409, { message: 'This request is already Rejected.' }), translate))
      .toBe(key('alreadyDecided'));
    expect(resolveWalletError(httpError(400, { message: 'Another request is already processing this approval.' }), translate))
      .toBe(key('inProgress'));
  });

  it('keeps the existing mappings unchanged', () => {
    expect(resolveWalletError(httpError(403, { errorCode: 'WALLET_ADJUSTMENT_SAME_ADMIN_NOT_ALLOWED' }), translate))
      .toBe(key('sameAdminNotAllowed'));
    expect(resolveWalletError(httpError(400, { message: 'Insufficient balance for this debit' }), translate))
      .toBe(key('insufficientBalance'));
    expect(resolveWalletError(httpError(404, { errorCode: 'WALLET_ADJUSTMENT_APPROVAL_NOT_FOUND' }), translate))
      .toBe(key('entryNotFound'));
    expect(resolveWalletError(httpError(500, null), translate)).toBe(key('network'));
    expect(resolveWalletError(httpError(409, { message: 'Something else' }), translate)).toBe(key('generic'));
  });
});
