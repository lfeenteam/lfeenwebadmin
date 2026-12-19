import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertCircle, IconCheck, IconCreditCard, IconInfoCircle, IconReceiptOff, IconReceiptRefund, IconX,
} from 'angular-tabler-icons/icons';
import { NEVER, of, throwError } from 'rxjs';

import { CancellationResolveDialogComponent, CancellationResolveDialogData } from './cancellation-resolve-dialog.component';
import { CancellationRefundsService } from '../cancellation-refunds.service';
import { CancellationRefund } from '../cancellation-refund.model';
import {
  RefundResolveDialogComponent, RefundResolveDialogData,
} from '../../ban-refunds/refund-resolve-dialog/refund-resolve-dialog.component';
import { ListingBanService } from '../../../services/listing-ban.service';
import { ListingBanRefund, NO_REFUND_WALLET_CREDIT } from '../../../interfaces/listing-ban.model';

/**
 * BUG-3828: the «resolved manually» amount took 10.555 and sent it as is; the column keeps two
 * places, so what was recorded could differ from what the admin typed by a halala. Both resolve
 * dialogs (cancellation refunds, and ban refunds in gateway and wallet-credit modes) now stop
 * more than two decimals in place, and the ban dialog no longer pins REFUND_RECORD_FAILED to
 * "amount above what's owed" — the backend uses that code for several reasons.
 */
describe('Resolve dialogs: refunded amount allows two decimals at most (BUG-3828)', () => {
  function configure(providers: unknown[], data: unknown) {
    TestBed.configureTestingModule({
      imports: [
        TranslateModule.forRoot(),
        TablerIconsModule.pick({
          IconAlertCircle, IconCheck, IconCreditCard, IconInfoCircle, IconReceiptOff, IconReceiptRefund, IconX,
        }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        ...(providers as never[]),
      ],
    });
  }

  async function render<T>(type: Type<T>): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  describe('cancellation refunds — «تم الحل يدويًا»', () => {
    const data: CancellationResolveDialogData = {
      row: { id: 2, bookingNumber: '261022114917215', amount: 100 } as unknown as CancellationRefund,
      currencyLabel: 'SAR',
    };
    let fixture: ComponentFixture<CancellationResolveDialogComponent>;
    let markResolved: jasmine.Spy;

    beforeEach(async () => {
      markResolved = jasmine.createSpy('markResolved').and.returnValue(of({ id: 2 }));
      configure([{ provide: CancellationRefundsService, useValue: { markResolved } }], data);
      fixture = await render(CancellationResolveDialogComponent);
    });

    afterEach(() => fixture.destroy());

    it('stops 10.555 with a message and sends nothing (the QA steps)', () => {
      const c = fixture.componentInstance;
      c.amount = 10.555;
      c.referenceNumber = 'TRANSFER-123';
      c.submit();
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountDecimals');
      expect(markResolved).not.toHaveBeenCalled();
    });

    it('also stops 0.001 and a typed "1.999"', () => {
      const c = fixture.componentInstance;
      c.amount = 0.001;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountDecimals');
      c.amount = '1.999';
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountDecimals');
    });

    it('accepts 10.55, 10.550, 0.01 and the full amount, and sends them unchanged', () => {
      const c = fixture.componentInstance;
      for (const [typed, sent] of [[10.55, 10.55], ['10.550', 10.55], [0.01, 0.01], [100, 100]] as const) {
        markResolved.calls.reset();
        c.submitting = false;
        c.amount = typed;
        expect(c.amountError).withContext(String(typed)).toBeNull();
        c.submit();
        expect(markResolved).toHaveBeenCalledOnceWith(2, { refundedAmount: sent });
      }
    });

    it('sends 0.1 + 0.2 as 0.3, not 0.30000000000000004', () => {
      const c = fixture.componentInstance;
      c.amount = 0.1 + 0.2;
      expect(c.amountError).toBeNull();
      c.submit();
      expect(markResolved).toHaveBeenCalledOnceWith(2, { refundedAmount: 0.3 });
    });

    it('shows the riyal symbol, not «ر.س», in the intro and the "above what is due" error', async () => {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', { d3: { cancellationRefunds: { resolveDialog: {
        desc: 'المبلغ المستحق: {{amount}} {{currency}}. لن يحاول النظام',
        errors: { amountAbove: 'المبلغ لا يمكن أن يتجاوز المستحق ({{amount}} {{currency}})' },
      } } } });
      translate.use('ar');
      const c = fixture.componentInstance;
      c.amount = 150;
      c.submit();
      fixture.detectChanges();
      const desc = fixture.nativeElement.querySelector('.rf-desc') as HTMLElement;
      const error = fixture.nativeElement.querySelector('#cr-resolve-amount-err') as HTMLElement;
      for (const el of [desc, error]) {
        expect(el.querySelector('app-lp-riyal')).withContext(el.className).not.toBeNull();
        expect(el.textContent).not.toContain('SAR');
        expect(el.textContent).not.toContain('ر.س');
      }
      expect(desc.textContent!.replace(/\s+/g, ' ')).toContain('المبلغ المستحق: 100.00 . لن يحاول النظام');
      expect(error.textContent!.replace(/\s+/g, ' ').trim()).toBe('المبلغ لا يمكن أن يتجاوز المستحق (100.00 )');
    });

    it('keeps the existing checks in the same order', () => {
      const c = fixture.componentInstance;
      c.amount = '';
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountRequired');
      c.amount = 0;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountPositive');
      c.amount = 999999;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountAbove');
      // Both wrong: the decimals message first, so fixing it then shows the next one.
      c.amount = 100.005;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountDecimals');
    });
  });

  describe('ban refunds — «تم الحل»', () => {
    const data: RefundResolveDialogData = {
      row: { id: 7, bookingNumber: 'B-7', amount: 100 } as unknown as ListingBanRefund,
      currencyLabel: 'SAR',
    };
    let fixture: ComponentFixture<RefundResolveDialogComponent>;
    let markRefundResolved: jasmine.Spy;

    beforeEach(async () => {
      markRefundResolved = jasmine.createSpy('markRefundResolved').and.returnValue(of({ id: 7 }));
      configure([{ provide: ListingBanService, useValue: { markRefundResolved } }], data);
      fixture = await render(RefundResolveDialogComponent);
    });

    afterEach(() => fixture.destroy());

    it('shows the riyal symbol, not «ر.س», in the intro', () => {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', { d3: { banRefunds: { resolveDialog: { desc: 'عن الحجز {{booking}}، المبلغ المستحق {{amount}}.' } } } });
      translate.use('ar');
      fixture.detectChanges();
      const desc = fixture.nativeElement.querySelector('.rf-desc') as HTMLElement;
      expect(desc.querySelector('app-lp-riyal')).not.toBeNull();
      expect(desc.textContent).not.toContain('SAR');
      expect(desc.textContent!.replace(/\s+/g, ' ').trim()).toBe('عن الحجز B-7، المبلغ المستحق 100.00 .');
    });

    it('gateway mode: stops 10.555 and sends nothing', () => {
      const c = fixture.componentInstance;
      c.amount = 10.555;
      c.submit();
      expect(c.amountError).toBe('d3.banRefunds.resolveDialog.errors.amountDecimals');
      expect(markRefundResolved).not.toHaveBeenCalled();
    });

    it('gateway mode: sends 10.55 as is', () => {
      const c = fixture.componentInstance;
      c.amount = 10.55;
      c.submit();
      expect(markRefundResolved).toHaveBeenCalledOnceWith(7, jasmine.objectContaining({
        resolvedWithoutRefund: false, refundedAmount: 10.55,
      }));
    });

    function walletCredit(c: RefundResolveDialogComponent): void {
      c.setMode('noRefund');
      c.reasonCategory = NO_REFUND_WALLET_CREDIT;
      c.note = 'Credited to the guest wallet after a call';
    }

    it('wallet credit: stops 10.555 and sends nothing', () => {
      const c = fixture.componentInstance;
      walletCredit(c);
      c.amount = 10.555;
      c.submit();
      expect(c.amountError).toBe('d3.banRefunds.resolveDialog.errors.amountDecimals');
      expect(markRefundResolved).not.toHaveBeenCalled();
    });

    it('wallet credit: sends 10.55 as is', () => {
      const c = fixture.componentInstance;
      walletCredit(c);
      c.amount = 10.55;
      c.submit();
      expect(markRefundResolved).toHaveBeenCalledOnceWith(7, jasmine.objectContaining({
        resolvedWithoutRefund: true, refundedAmount: 10.55,
      }));
    });

    it('other no-refund reasons have no amount, so no amount error', () => {
      const c = fixture.componentInstance;
      c.setMode('noRefund');
      c.reasonCategory = 1 as never;
      c.amount = 10.555;
      expect(c.amountError).toBeNull();
    });

    function failWith(error: object): void {
      markRefundResolved.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error })));
      const c = fixture.componentInstance;
      c.amount = 10;
      c.submit();
    }

    it('REFUND_RECORD_FAILED shows the server reason, not "above what is owed"', () => {
      failWith({ errorCode: 'REFUND_RECORD_FAILED', message: 'Booking not found' });
      expect(fixture.componentInstance.serverError).toBe('Booking not found');
    });

    it('REFUND_RECORD_FAILED without a message falls back to a general reason', () => {
      failWith({ errorCode: 'REFUND_RECORD_FAILED' });
      expect(fixture.componentInstance.serverError).toBe('d3.banRefunds.resolveDialog.errors.recordFailed');
    });

    it('the other mapped codes keep their own text', () => {
      failWith({ errorCode: 'NO_CLIENT_FOR_WALLET_CREDIT', message: 'server text' });
      expect(fixture.componentInstance.serverError).toBe('d3.banRefunds.resolveDialog.errors.noClientForWallet');
    });

    it('a stale case still closes the dialog on 400 (the backend sends 400, not 409)', () => {
      failWith({ errorCode: 'REFUND_NOT_IN_MANUAL_REVIEW' });
      const ref = TestBed.inject(MatDialogRef) as unknown as { close: jasmine.Spy };
      expect(ref.close).toHaveBeenCalledWith(jasmine.objectContaining({ kind: 'stale' }));
    });
  });
});
