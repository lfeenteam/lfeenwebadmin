import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconCheck, IconInfoCircle, IconReceiptRefund, IconX } from 'angular-tabler-icons/icons';
import { NEVER, of } from 'rxjs';

import { EsimRefundDialogComponent, EsimRefundDialogData } from './esim-refund-dialog.component';
import { EsimService } from '../services/esim.service';
import {
  CancellationResolveDialogComponent, CancellationResolveDialogData,
} from '../../cancellation-refunds/cancellation-resolve-dialog/cancellation-resolve-dialog.component';
import { CancellationRefundsService } from '../../cancellation-refunds/cancellation-refunds.service';
import { CancellationRefund } from '../../cancellation-refunds/cancellation-refund.model';

/**
 * BUG-3887: amount fields in the admin dialogs were <input type="number">, which drops what an
 * Arabic keyboard types («١٥٠») and leaves the field empty with no message. They now use
 * appNumericInput like the discount codes, so «١٥٠» reaches the model as 150.
 */
describe('Admin amount fields accept Arabic-Indic digits (BUG-3887)', () => {
  function configure(extraProviders: unknown[], data: unknown) {
    TestBed.configureTestingModule({
      imports: [
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconCheck, IconInfoCircle, IconReceiptRefund, IconX }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        ...(extraProviders as never[]),
      ],
    });
  }

  async function render<T>(type: Type<T>): Promise<ComponentFixture<T>> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  function type(fixture: ComponentFixture<unknown>, selector: string, value: string): HTMLInputElement {
    const el = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
    el.value = value;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return el;
  }

  describe('eSIM order refund (#esim-refund-amount)', () => {
    const data: EsimRefundDialogData = { orderId: 'o1', packageName: 'Saudi 1 day', totalSar: 170, refundedSar: 0, remainingSar: 170 };
    let fixture: ComponentFixture<EsimRefundDialogComponent>;
    let refundOrder: jasmine.Spy;

    beforeEach(async () => {
      refundOrder = jasmine.createSpy('refundOrder').and.returnValue(of({}));
      configure([{ provide: EsimService, useValue: { refundOrder } }], data);
      fixture = await render(EsimRefundDialogComponent);
    });

    afterEach(() => fixture.destroy());

    it('is a text field (type=number would drop «١٥٠»)', () => {
      const el = fixture.nativeElement.querySelector('#esim-refund-amount') as HTMLInputElement;
      expect(el.type).toBe('text');
    });

    it('turns «١٥٠» into 150 and sends it', () => {
      const el = type(fixture, '#esim-refund-amount', '١٥٠');
      expect(el.value).toBe('150');
      expect(fixture.componentInstance.amount).toBe(150);
      expect(fixture.componentInstance.amountError).toBeNull();
      fixture.componentInstance.reason = 'qa';
      fixture.componentInstance.submit();
      expect(refundOrder).toHaveBeenCalledOnceWith('o1', { amount: 150, reason: 'qa' });
    });

    it('keeps the Arabic decimal mark «٫» and the existing decimals check', () => {
      type(fixture, '#esim-refund-amount', '١٢٫٥');
      expect(fixture.componentInstance.amount).toBe(12.5);
      expect(fixture.componentInstance.amountError).toBeNull();
      type(fixture, '#esim-refund-amount', '١٫٠٠٥');
      expect(fixture.componentInstance.amountError).toBe('d3.esim.refund.errors.amountTooManyDecimals');
    });

    it('still types Latin digits as before, and an empty field is a full refund', () => {
      type(fixture, '#esim-refund-amount', '150');
      expect(fixture.componentInstance.amount).toBe(150);
      type(fixture, '#esim-refund-amount', '');
      expect(fixture.componentInstance.amount).toBeNull();
    });
  });

  describe('cancellation refund — mark resolved (#cr-resolve-amount)', () => {
    const data: CancellationResolveDialogData = {
      row: { id: 1, bookingNumber: 'B-1', amount: 300 } as unknown as CancellationRefund,
      currencyLabel: 'SAR',
    };
    let fixture: ComponentFixture<CancellationResolveDialogComponent>;

    beforeEach(async () => {
      configure([{ provide: CancellationRefundsService, useValue: { markResolved: () => NEVER } }], data);
      fixture = await render(CancellationResolveDialogComponent);
    });

    afterEach(() => fixture.destroy());

    it('shows the prefilled amount', () => {
      const el = fixture.nativeElement.querySelector('#cr-resolve-amount') as HTMLInputElement;
      expect(el.value).toBe('300');
    });

    it('turns «١٥٠» into 150', () => {
      const el = type(fixture, '#cr-resolve-amount', '١٥٠');
      expect(el.value).toBe('150');
      expect(fixture.componentInstance.amount).toBe(150);
    });
  });
});
