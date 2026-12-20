import { ChangeDetectorRef, ElementRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { EsimService } from '../services/esim.service';
import { EsimRefundDialogComponent, EsimRefundDialogData, hasAtMostTwoDecimals } from './esim-refund-dialog.component';

describe('hasAtMostTwoDecimals — refund amounts must fit in halalas (BUG-2650)', () => {
  it('accepts whole amounts and one or two decimal places', () => {
    [1, 17, 5.5, 5.01, 0.01, 16.99, 1.1, 0.3].forEach(n => expect(hasAtMostTwoDecimals(n)).withContext(String(n)).toBeTrue());
  });

  it('rejects three or more decimal places, including values with no plain-decimal form', () => {
    [5.005, 0.001, 1.999999, 16.999, 1e-7].forEach(n => expect(hasAtMostTwoDecimals(n)).withContext(String(n)).toBeFalse());
  });
});

describe('EsimRefundDialogComponent — amount validation (BUG-2650)', () => {
  const data: EsimRefundDialogData = {
    orderId: '85284c1e-0dea-41b1-aaf0-87a49ec9ff28',
    packageName: 'Saudi 1 day',
    totalSar: 17,
    refundedSar: 0,
    remainingSar: 17,
  };
  let service: jasmine.SpyObj<EsimService>;
  let component: EsimRefundDialogComponent;

  beforeEach(() => {
    service = jasmine.createSpyObj<EsimService>('EsimService', ['refundOrder']);
    service.refundOrder.and.returnValue(of({} as any));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', ['close']) },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: EsimService, useValue: service },
        // Not rendered here, so the view-level tokens the dialog injects (focus after an error, BUG-3882) are stubbed.
        { provide: ChangeDetectorRef, useValue: { detectChanges: () => undefined } },
        { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
      ],
    });
    // Only the class logic is under test, so the template isn't rendered.
    component = TestBed.runInInjectionContext(() => new EsimRefundDialogComponent());
    component.reason = 'qa';
  });

  for (const amount of [5.005, 0.001, 1.999999, '5.005']) {
    it(`shows the decimals error and does not send ${JSON.stringify(amount)}`, () => {
      component.amount = amount;
      expect(component.amountError).toBe('d3.esim.refund.errors.amountTooManyDecimals');
      component.submit();
      expect(service.refundOrder).not.toHaveBeenCalled();
    });
  }

  it('sends an amount with two decimal places', () => {
    component.amount = 5.01;
    expect(component.amountError).toBeNull();
    component.submit();
    expect(service.refundOrder).toHaveBeenCalledOnceWith(data.orderId, { amount: 5.01, reason: 'qa' });
  });

  it('sends a full refund (amount null) when the field is empty', () => {
    component.amount = '';
    component.submit();
    expect(service.refundOrder).toHaveBeenCalledOnceWith(data.orderId, { amount: null, reason: 'qa' });
  });

  it('keeps the existing checks: zero/negative first, then above the remaining amount', () => {
    component.amount = 0;
    expect(component.amountError).toBe('d3.esim.refund.errors.amountPositive');
    component.amount = -0.005;
    expect(component.amountError).toBe('d3.esim.refund.errors.amountPositive');
    component.amount = 17.01;
    expect(component.amountError).toBe('d3.esim.refund.errors.amountAboveRemaining');
    component.amount = 17.001;
    expect(component.amountError).toBe('d3.esim.refund.errors.amountTooManyDecimals');
    component.amount = 17;
    expect(component.amountError).toBeNull();
  });
});
