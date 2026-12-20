import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, of } from 'rxjs';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { ServiceFormDialogComponent } from './service-form-dialog/service-form-dialog.component';
import { IntegrationFieldDialogComponent } from './integration-field-dialog/integration-field-dialog.component';
import { PeriodOptionDialogComponent } from './period-option-dialog/period-option-dialog.component';
import { PricingRowDialogComponent } from './pricing-row-dialog/pricing-row-dialog.component';

/**
 * BUG-4389: the subscription form dialogs (service, integration field, period option, pricing row)
 * closed on Esc / backdrop and dropped what was typed. They now behave like the BUG-4246 dialogs:
 * unchanged → close at once; changed → «المغادرة دون حفظ؟» first; never while saving.
 */
describe('Subscription form dialogs — Esc / backdrop (BUG-4389)', () => {
  let backdrop: Subject<MouseEvent>;
  let keys: Subject<KeyboardEvent>;
  let dialogRef: { disableClose: boolean; close: jasmine.Spy; backdropClick: () => Subject<MouseEvent>; keydownEvents: () => Subject<KeyboardEvent> };
  let confirmAnswer: boolean | undefined;
  let openConfirm: jasmine.Spy;

  const esc = () => keys.next(new KeyboardEvent('keydown', { key: 'Escape' }));
  const clickBackdrop = () => backdrop.next(new MouseEvent('click'));

  function setup(data: unknown): void {
    backdrop = new Subject();
    keys = new Subject();
    confirmAnswer = undefined;
    dialogRef = { disableClose: false, close: jasmine.createSpy('close'), backdropClick: () => backdrop, keydownEvents: () => keys };
    openConfirm = jasmine.createSpy('open').and.callFake(() => ({
      componentRef: null,
      afterOpened: () => of(undefined),
      afterClosed: () => of(confirmAnswer),
    }));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: openConfirm } },
        { provide: SubscriptionsService, useValue: {} },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning', 'error', 'success']) },
      ],
    });
  }

  function make<T>(ctor: new (ref: any, data: any) => T): T {
    return TestBed.runInInjectionContext(() => new ctor(TestBed.inject(MatDialogRef), TestBed.inject(MAT_DIALOG_DATA)));
  }

  /** Shared expectations: empty closes at once, typed asks first, stay / leave, busy does nothing. */
  function expectGuarded(open: () => { edit: () => void; busy: (b: boolean) => void }): void {
    it('keeps Material from closing it by itself', () => {
      open();
      expect(dialogRef.disableClose).toBeTrue();
    });

    it('unchanged: Esc closes at once, no question', () => {
      open();
      esc();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('unchanged: a backdrop click closes at once, no question', () => {
      open();
      clickBackdrop();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('changed + Esc: asks first; «stay» keeps the dialog open', fakeAsync(() => {
      open().edit();
      confirmAnswer = false;
      esc();
      flushMicrotasks();
      expect(openConfirm).toHaveBeenCalledTimes(1);
      expect(dialogRef.close).not.toHaveBeenCalled();
    }));

    it('changed + backdrop: asks first; «leave» closes', fakeAsync(() => {
      open().edit();
      confirmAnswer = true;
      clickBackdrop();
      flushMicrotasks();
      expect(openConfirm).toHaveBeenCalledTimes(1);
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    }));

    it('while saving: Esc / backdrop do nothing', () => {
      const c = open();
      c.edit();
      c.busy(true);
      esc();
      clickBackdrop();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  }

  describe('service form — create', () => {
    expectGuarded(() => {
      setup({ mode: 'create' });
      const c = make(ServiceFormDialogComponent);
      return { edit: () => (c.nameAr = 'خدمة الرسائل'), busy: b => (c.submitting = b) };
    });

    it('whitespace alone is not an edit', () => {
      setup({ mode: 'create' });
      const c = make(ServiceFormDialogComponent);
      c.nameAr = '   ';
      esc();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('service form — edit', () => {
    const item = {
      id: 7, key: 'smsGateway', nameAr: 'بوابة الرسائل', nameEn: 'SMS Gateway', descriptionAr: null, descriptionEn: null,
      categoryLabel: 'Other', logoUrl: null, displayOrder: 3,
    };
    expectGuarded(() => {
      setup({ mode: 'edit', item });
      const c = make(ServiceFormDialogComponent);
      return { edit: () => (c.descriptionAr = 'وصف جديد'), busy: b => (c.submitting = b) };
    });
  });

  describe('integration field', () => {
    expectGuarded(() => {
      setup({ subscriptionServiceId: 1, existingKeys: [] });
      const c = make(IntegrationFieldDialogComponent);
      return { edit: () => (c.labelAr = 'مفتاح الواجهة'), busy: b => (c.submitting = b) };
    });

    it('picking required / optional alone counts as an edit', () => {
      setup({ subscriptionServiceId: 1, existingKeys: [] });
      const c = make(IntegrationFieldDialogComponent);
      c.isRequired = true;
      esc();
      expect(openConfirm).toHaveBeenCalledTimes(1);
    });
  });

  describe('period option — create', () => {
    expectGuarded(() => {
      setup({ subscriptionServiceId: 1, tiers: [], option: null, nextDisplayOrder: 1 });
      const c = make(PeriodOptionDialogComponent);
      return { edit: () => (c.price = 99), busy: b => (c.submitting = b) };
    });
  });

  describe('period option — edit', () => {
    const option = { id: 4, durationInDays: 30, nameAr: 'شهري', nameEn: 'Monthly', price: 50, displayOrder: 1, discountType: null, discountValue: null };
    expectGuarded(() => {
      setup({ subscriptionServiceId: 1, tiers: [], option, nextDisplayOrder: 2 });
      const c = make(PeriodOptionDialogComponent);
      return { edit: () => (c.nameAr = 'شهري مميز'), busy: b => (c.submitting = b) };
    });
  });

  describe('pricing row', () => {
    const activeRates = [{ subscriptionServiceTierId: null, usageUnitType: 'PerUnit', usageUnitPrice: 1.5, usageMaxFeeAmount: null, currencyCode: 'SAR' }];
    expectGuarded(() => {
      setup({ subscriptionServiceId: 1, tiers: [], activeRates });
      const c = make(PricingRowDialogComponent);
      return { edit: () => (c.usageUnitPrice = 2), busy: b => (c.submitting = b) };
    });

    it('the loaded rate of the chosen tier is not an edit', () => {
      setup({ subscriptionServiceId: 1, tiers: [], activeRates });
      const c = make(PricingRowDialogComponent);
      expect(c.usageUnitPrice).toBe(1.5);
      esc();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });

    it('switching tier reloads the baseline, so it is not an edit', () => {
      setup({ subscriptionServiceId: 1, tiers: [{ id: 9, isDefault: false }], activeRates });
      const c = make(PricingRowDialogComponent);
      c.tierSelection = 9;
      c.loadExisting();
      esc();
      expect(openConfirm).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledTimes(1);
    });
  });
});
