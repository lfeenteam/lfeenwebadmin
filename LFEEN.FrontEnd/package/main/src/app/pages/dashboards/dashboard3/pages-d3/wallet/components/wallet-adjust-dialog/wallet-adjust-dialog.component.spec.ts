import { TestBed } from '@angular/core/testing';
import { EMPTY } from 'rxjs';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { WalletService } from '../../services/wallet.service';
import { WalletAdjustDialogComponent, WalletAdjustDialogData } from './wallet-adjust-dialog.component';

const dialogRef = {
  disableClose: false,
  backdropClick: () => EMPTY,
  keydownEvents: () => EMPTY,
  close: () => {},
} as unknown as MatDialogRef<WalletAdjustDialogComponent>;

function create(balance: number, extra: Partial<WalletAdjustDialogData> = {}): WalletAdjustDialogComponent {
  const data: WalletAdjustDialogData = {
    merchantAccountId: 'm1',
    currentBalance: balance,
    currencyIconSrc: '',
    isTextCurrency: false,
    categories: [],
    ...extra,
  };
  const c = TestBed.runInInjectionContext(() => new WalletAdjustDialogComponent(dialogRef, data));
  if (!c.isCorrection) c.category = 'Other';
  c.reason = 'test reason';
  return c;
}

describe('WalletAdjustDialogComponent amount validation (BUG-3846)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (k: string) => k, currentLang: 'ar' } },
        { provide: ToastrService, useValue: { error: () => {} } },
        { provide: WalletService, useValue: {} },
      ],
    });
  });

  it('a negative value with Credit stays a credit — no "debit exceeds balance" message', () => {
    const c = create(0);
    c.direction = 'Credit';
    c.amount = -5;
    expect(c.signedAmount).toBe(5);
    expect(c.exceedsBalance).toBeFalse();
  });

  it('a negative value with Debit stays a debit', () => {
    const c = create(100);
    c.direction = 'Debit';
    c.amount = -5;
    expect(c.signedAmount).toBe(-5);
  });

  it('zero shows the "amount" message and keeps Continue disabled', () => {
    const c = create(100);
    c.amount = 0;
    expect(c.amountNotPositive).toBeTrue();
    expect(c.canContinue).toBeFalse();
  });

  it('an empty field shows no message', () => {
    const c = create(100);
    c.amount = null;
    expect(c.amountNotPositive).toBeFalse();
    expect(c.canContinue).toBeFalse();
  });

  it('unchanged: a valid credit can continue', () => {
    const c = create(0);
    c.amount = 50;
    expect(c.amountNotPositive).toBeFalse();
    expect(c.canContinue).toBeTrue();
  });

  it('unchanged: a debit above the balance still shows "exceeds balance"', () => {
    const c = create(10);
    c.direction = 'Debit';
    c.amount = 20;
    expect(c.exceedsBalance).toBeTrue();
    expect(c.canContinue).toBeFalse();
  });

  it('unchanged: "should not exist" in correction mode shows no amount message', () => {
    const c = create(100, { correction: { entryId: 'abcdef1234', signedAmount: 30, createdAtUtc: '2026-12-01T10:00:00Z' } });
    c.shouldNotExist = true;
    c.amount = 0;
    expect(c.amountNotPositive).toBeFalse();
    expect(c.signedAmount).toBe(-30);
  });
});
