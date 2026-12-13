import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, provideZoneChangeDetection, Type } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconCheck, IconInfoCircle, IconReceiptRefund, IconX } from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';

import { EsimRefundDialogComponent, EsimRefundDialogData } from './esim-refund-dialog.component';
import { EsimService } from '../services/esim.service';
import {
  CancellationResolveDialogComponent, CancellationResolveDialogData,
} from '../../cancellation-refunds/cancellation-resolve-dialog/cancellation-resolve-dialog.component';
import { CancellationRefundsService } from '../../cancellation-refunds/cancellation-refunds.service';
import { CancellationRefund } from '../../cancellation-refunds/cancellation-refund.model';

/** Real timers on purpose: the render is coalesced like in the app. */
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * BUG-3882: a money dialog that stays open after a failed request used to leave focus on <body>
 * (the focused confirm button was disabled while sending). It must land on the error message.
 */
describe('Money dialogs keep focus after a failed request (BUG-3882)', () => {
  let response: Subject<unknown>;
  let close: jasmine.Spy;
  let zone: NgZone;

  function configure(extraProviders: unknown[], data: unknown) {
    response = new Subject();
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconCheck, IconInfoCircle, IconReceiptRefund, IconX }),
      ],
      providers: [
        provideZoneChangeDetection({ eventCoalescing: true }),
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close, backdropClick: () => NEVER, keydownEvents: () => NEVER, disableClose: true } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        ...(extraProviders as never[]),
      ],
    });
    zone = TestBed.inject(NgZone);
  }

  async function render<T>(type: Type<T>): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  /** Enter on the confirm button like a keyboard user; the answer arrives in the zone like HttpClient's. */
  async function submitAndFail(fixture: ComponentFixture<unknown>, err: HttpErrorResponse, focusFellToBody = false) {
    const submit = () => fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
    submit().focus();
    zone.run(() => submit().click());
    fixture.detectChanges();
    await fixture.whenStable();
    expect(submit().disabled).withContext('locked while sending').toBeTrue();
    // What QA saw in Chromium: its focus fixup drops focus from the disabled button to <body>.
    if (focusFellToBody) submit().blur();
    zone.run(() => response.error(err));
    // Nothing else renders the answer: the dialog has to do it itself.
    await wait(30);
  }

  describe('eSIM order refund', () => {
    let fixture: ComponentFixture<EsimRefundDialogComponent>;
    const data: EsimRefundDialogData = { orderId: 'o1', packageName: 'Saudi 1 day', totalSar: 17, refundedSar: 0, remainingSar: 17 };

    beforeEach(async () => {
      configure([{ provide: EsimService, useValue: { refundOrder: () => response } }], data);
      fixture = await render(EsimRefundDialogComponent);
      fixture.componentInstance.reason = 'qa';
      fixture.detectChanges();
      await fixture.whenStable();
    });

    afterEach(() => fixture.destroy());

    it('moves focus from <body> to the error message on a 500 (the reported case)', async () => {
      await submitAndFail(fixture, new HttpErrorResponse({ status: 500 }), true);
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('.ezr-server'));
    });

    it('moves focus to the error message on a 500 when it stayed on the confirm button', async () => {
      await submitAndFail(fixture, new HttpErrorResponse({ status: 500 }));
      const alert = fixture.nativeElement.querySelector('.ezr-server[role="alert"]') as HTMLElement;
      expect(alert).withContext('the error is shown').not.toBeNull();
      expect(document.activeElement).toBe(alert);
      expect(close).not.toHaveBeenCalled();
    });

    it('moves focus to the error message on a dropped connection (status 0)', async () => {
      await submitAndFail(fixture, new HttpErrorResponse({ status: 0 }));
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('.ezr-server'));
    });
  });

  describe('cancellation refund — mark resolved', () => {
    let fixture: ComponentFixture<CancellationResolveDialogComponent>;
    const data: CancellationResolveDialogData = {
      row: { id: 1, bookingNumber: 'B-1', amount: 100 } as unknown as CancellationRefund,
      currencyLabel: 'SAR',
    };

    beforeEach(async () => {
      configure([{ provide: CancellationRefundsService, useValue: { markResolved: () => response } }], data);
      fixture = await render(CancellationResolveDialogComponent);
    });

    afterEach(() => fixture.destroy());

    it('moves focus to the error message on a network failure and keeps the dialog open', async () => {
      await submitAndFail(fixture, new HttpErrorResponse({ status: 0 }), true);
      expect(document.activeElement).toBe(fixture.nativeElement.querySelector('.rf-server-error'));
      expect(close).not.toHaveBeenCalled();
    });

    it('still closes as stale on a 409-style REFUND_NOT_IN_MANUAL_REVIEW (the page then restores focus)', async () => {
      await submitAndFail(fixture, new HttpErrorResponse({ status: 409, error: { errorCode: 'REFUND_NOT_IN_MANUAL_REVIEW' } }));
      expect(close).toHaveBeenCalledWith(jasmine.objectContaining({ kind: 'stale' }));
    });
  });
});
