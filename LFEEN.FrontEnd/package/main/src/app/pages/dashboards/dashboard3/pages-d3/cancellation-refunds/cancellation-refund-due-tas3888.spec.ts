import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertCircle, IconCheck, IconChevronDown, IconCircleCheck, IconHandStop, IconRefresh, IconReceiptRefund, IconX,
} from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, NEVER, of, throwError } from 'rxjs';

import { CancellationRefund, hasRefundDue, refundDue } from './cancellation-refund.model';
import { CancellationRefundsService } from './cancellation-refunds.service';
import { CancellationRefundsComponent } from './cancellation-refunds.component';
import {
  CancellationResolveDialogComponent, CancellationResolveDialogData,
} from './cancellation-resolve-dialog/cancellation-resolve-dialog.component';
import { LoginService } from '../../services/login/login.service';

const ICONS = { IconAlertCircle, IconCheck, IconChevronDown, IconCircleCheck, IconHandStop, IconRefresh, IconReceiptRefund, IconX };

/**
 * TAS-3888 (follow-up of BUG-4900): the most an admin can record as refunded by cash / transfer
 * is what the guest is owed after the cancellation fee (refundDueAmount), not everything still
 * held (amount). Guest paid 1000 cash, fee 500 → amount = 1000, refundDueAmount = 500.
 */
function row(extra: Partial<CancellationRefund> = {}): CancellationRefund {
  return {
    id: 9, bookingId: 'b', accountId: 'a', bookingNumber: '261229000001', propertyId: 1, propertyName: 'Villa',
    unitId: 2, unitNumber: '7', guestName: 'Guest', amount: 1000, currencyCode: 'SAR', attempts: 6,
    lastError: null, failureReasonCode: 'MANUAL_REFUND_REQUIRED', failureReason: null,
    createdAtUtc: '2026-12-20T10:00:00Z', lastAttemptAtUtc: null,
    ...extra,
  };
}

describe('TAS-3888 — due to guest (refundDueAmount)', () => {
  describe('refundDue()', () => {
    it('uses refundDueAmount when it was sent, 0 included', () => {
      expect(refundDue(row({ refundDueAmount: 500 }))).toBe(500);
      expect(refundDue(row({ refundDueAmount: 0 }))).toBe(0);
      expect(hasRefundDue(row({ refundDueAmount: 0 }))).toBeTrue();
    });

    it('falls back to the held amount while the backend does not send it', () => {
      expect(refundDue(row())).toBe(1000);
      expect(refundDue(row({ refundDueAmount: null }))).toBe(1000);
      expect(hasRefundDue(row({ refundDueAmount: null }))).toBeFalse();
    });
  });

  describe('resolve dialog', () => {
    let markResolved: jasmine.Spy;
    let close: jasmine.Spy;

    function open(r: CancellationRefund): ComponentFixture<CancellationResolveDialogComponent> {
      markResolved = jasmine.createSpy('markResolved').and.returnValue(of({ id: r.id }));
      close = jasmine.createSpy('close');
      const data: CancellationResolveDialogData = { row: r, currencyLabel: 'SAR' };
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), TablerIconsModule.pick(ICONS)],
        providers: [
          provideNoopAnimations(),
          { provide: MatDialogRef, useValue: { close, backdropClick: () => NEVER, keydownEvents: () => NEVER } },
          { provide: MAT_DIALOG_DATA, useValue: data },
          { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
          { provide: CancellationRefundsService, useValue: { markResolved } },
        ],
      });
      const fixture = TestBed.createComponent(CancellationResolveDialogComponent);
      fixture.detectChanges();
      return fixture;
    }

    it('prefills the amount due (500), not the amount held (1000)', () => {
      const c = open(row({ refundDueAmount: 500 })).componentInstance;
      expect(c.amount).toBe(500);
      expect(c.amountText).toBe('500.00');
    });

    it('stops 1000 and 500.01 locally and sends nothing', () => {
      const c = open(row({ refundDueAmount: 500 })).componentInstance;
      for (const typed of [1000, 500.01, '501']) {
        c.amount = typed;
        expect(c.amountError).withContext(String(typed)).toBe('d3.cancellationRefunds.resolveDialog.errors.amountAbove');
      }
      c.amount = 1000;
      c.submit();
      expect(markResolved).not.toHaveBeenCalled();
    });

    it('sends 500 and anything below it', () => {
      const c = open(row({ refundDueAmount: 500 })).componentInstance;
      c.submit();
      expect(markResolved).toHaveBeenCalledOnceWith(9, { refundedAmount: 500 });
      markResolved.calls.reset();
      c.submitting = false;
      c.amount = 250.5;
      c.submit();
      expect(markResolved).toHaveBeenCalledOnceWith(9, { refundedAmount: 250.5 });
    });

    it('shows the held amount under the field when the fee made the due smaller', () => {
      const fixture = open(row({ refundDueAmount: 500 }));
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', { d3: { cancellationRefunds: { resolveDialog: {
        heldHint: 'المبلغ المحجوز {{amount}} {{currency}}، وقد خُصمت منه رسوم الإلغاء.',
      } } } });
      translate.use('ar');
      fixture.detectChanges();
      expect(fixture.componentInstance.showsHeld).toBeTrue();
      const hint = fixture.nativeElement.querySelector('#cr-resolve-held') as HTMLElement;
      expect(hint).not.toBeNull();
      // The riyal symbol, not «ر.س» or SAR, like the intro.
      expect(hint.querySelector('app-lp-riyal')).not.toBeNull();
      expect(hint.textContent).toContain('المبلغ المحجوز');
      expect(hint.textContent).not.toContain('SAR');
    });

    it('no held hint when nothing was taken off', () => {
      const fixture = open(row({ refundDueAmount: 1000 }));
      expect(fixture.componentInstance.showsHeld).toBeFalse();
      expect(fixture.nativeElement.querySelector('#cr-resolve-held')).toBeNull();
    });

    it('fee took it all (due 0): nothing prefilled, every positive amount is above what is due', () => {
      const c = open(row({ refundDueAmount: 0 })).componentInstance;
      expect(c.amount).toBeNull();
      c.amount = 1;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountAbove');
    });

    it('backend not deployed yet (no refundDueAmount): behaves as before — held amount, no hint', () => {
      const fixture = open(row());
      const c = fixture.componentInstance;
      expect(c.amount).toBe(1000);
      expect(c.showsHeld).toBeFalse();
      c.amount = 1000;
      expect(c.amountError).toBeNull();
      c.amount = 1000.01;
      expect(c.amountError).toBe('d3.cancellationRefunds.resolveDialog.errors.amountAbove');
    });

    for (const message of [
      'لا يمكن أن يتجاوز المبلغ المسترد ما لا يزال مستحقًا للضيف بعد رسوم الإلغاء (500.00).',
      'يوجد استرداد آخر لهذا الحجز قيد التنفيذ. حدّث الصفحة ثم حاول مرة أخرى.',
    ]) {
      it(`REFUND_RECORD_FAILED shows the server text as is and keeps the dialog open: «${message.slice(0, 30)}…»`, () => {
        const fixture = open(row({ refundDueAmount: 500 }));
        markResolved.and.returnValue(throwError(() => new HttpErrorResponse({
          status: 400, error: { errorCode: 'REFUND_RECORD_FAILED', message },
        })));
        const c = fixture.componentInstance;
        c.submit();
        fixture.detectChanges();
        expect(c.serverError).toBe(message);
        expect(close).not.toHaveBeenCalled();
        expect(c.submitting).toBeFalse();
        expect((fixture.nativeElement.querySelector('.rf-server-error') as HTMLElement).textContent).toContain(message);
      });
    }
  });

  describe('list', () => {
    let fixture: ComponentFixture<CancellationRefundsComponent>;

    function render(items: CancellationRefund[]): void {
      TestBed.configureTestingModule({
        imports: [CancellationRefundsComponent, TranslateModule.forRoot(), TablerIconsModule.pick(ICONS)],
        providers: [
          provideNoopAnimations(),
          { provide: CancellationRefundsService, useValue: {
            getList: () => of({ items, pageNumber: 1, pageSize: 20, totalCount: items.length }),
          } },
          { provide: LoginService, useValue: { permissions: signal(['CancellationRefunds.Manage']) } },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'info']) },
          { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
          { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
          { provide: ActivatedRoute, useValue: {
            snapshot: { queryParamMap: convertToParamMap({}) },
            queryParamMap: new BehaviorSubject(convertToParamMap({})),
          } },
        ],
      });
      fixture = TestBed.createComponent(CancellationRefundsComponent);
      fixture.detectChanges();
    }

    afterEach(() => fixture?.destroy());

    it('shows "amount held" and "due to guest" as two columns', () => {
      render([row({ refundDueAmount: 500 })]);
      const heads = Array.from(fixture.nativeElement.querySelectorAll('.crx-lh > span'))
        .map(el => (el as HTMLElement).textContent!.trim());
      expect(heads).toContain('d3.cancellationRefunds.table.held');
      expect(heads).toContain('d3.cancellationRefunds.table.refundDue');
      const r = fixture.nativeElement.querySelector('.crx-r') as HTMLElement;
      expect(r.querySelector('.crx-amount')!.textContent).toContain('1,000.00');
      expect(r.querySelector('.crx-due')!.textContent).toContain('500.00');
    });

    it('shows a dash, not a guess, when the backend does not send the due yet', () => {
      render([row()]);
      const due = fixture.nativeElement.querySelector('.crx-r .crx-due') as HTMLElement;
      expect(due.querySelector('.crx-none')).not.toBeNull();
      expect(due.textContent).not.toContain('1,000.00');
    });

    it('header and row have the same number of cells', () => {
      render([row({ refundDueAmount: 500 })]);
      const heads = fixture.nativeElement.querySelectorAll('.crx-lh > *').length;
      const cells = fixture.nativeElement.querySelectorAll('.crx-r > *').length;
      expect(cells).toBe(heads);
    });
  });
});
