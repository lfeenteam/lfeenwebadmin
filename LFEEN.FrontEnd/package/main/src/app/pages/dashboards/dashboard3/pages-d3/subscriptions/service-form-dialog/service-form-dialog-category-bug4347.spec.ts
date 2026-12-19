import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of, throwError } from 'rxjs';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { isCategoryValidationError, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { SubscriptionCatalogItem } from '../interfaces/subscription.model';
import { ServiceFormDialogComponent, ServiceFormDialogData } from './service-form-dialog.component';

/**
 * BUG-4347: «إضافة خدمة» let the admin save without a category — the form said «جاهزة للإضافة», sent
 * "category":null, and the server's 400 (VALIDATION_ERROR on `category`) came back with the edit
 * wording «…اختر تصنيفًا آخر من «تعديل البيانات»…».
 */
describe('ServiceFormDialogComponent — category on create (BUG-4347)', () => {
  const categoryError = () => new HttpErrorResponse({
    status: 400,
    error: { success: false, errorCode: 'VALIDATION_ERROR', message: 'Invalid value.', errors: [{ field: 'category', message: 'Invalid value.' }] },
  });

  let service: jasmine.SpyObj<SubscriptionsService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<ServiceFormDialogComponent>>;

  function setup(data: ServiceFormDialogData): ServiceFormDialogComponent {
    service = jasmine.createSpyObj<SubscriptionsService>('SubscriptionsService', ['createCatalogItem', 'updateCatalogItem']);
    service.createCatalogItem.and.returnValue(of({} as any));
    service.updateCatalogItem.and.returnValue(of({} as any));
    dialogRef = jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER });
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: SubscriptionsService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning']) },
      ],
    });
    return TestBed.runInInjectionContext(
      () => new ServiceFormDialogComponent(TestBed.inject(MatDialogRef) as any, TestBed.inject(MAT_DIALOG_DATA)),
    );
  }

  const categoryCheck = (c: ServiceFormDialogComponent) =>
    c.checks.find(x => x.labelKey === 'd3.serviceForm.layout.checkCategory');

  describe('create', () => {
    let component: ServiceFormDialogComponent;

    beforeEach(() => {
      component = setup({ mode: 'create' });
      // The task's steps: both names, the key qaService, «مجاني» — and no category.
      component.key = 'qaService';
      component.nameAr = 'خدمة اختبار';
      component.nameEn = 'QA Service';
      component.billing = { ...component.billing, billingModel: 'Free' };
    });

    it('starts with no category and blocks «إضافة الخدمة» until one is chosen', () => {
      expect(component.category).toBeNull();
      expect(component.categoryOk).toBeFalse();
      expect(component.canSubmit).toBeFalse();
      component.submit();
      expect(service.createCatalogItem).not.toHaveBeenCalled();
    });

    it('lists the category in «قبل الحفظ», so the footer no longer says «جاهزة للإضافة»', () => {
      expect(categoryCheck(component)?.ok).toBeFalse();
      expect(component.missingCount).toBe(1);
      component.pickCategory('Messaging');
      expect(categoryCheck(component)?.ok).toBeTrue();
      expect(component.missingCount).toBe(0);
    });

    it('lists the category right after the names, before the key', () => {
      expect(component.checks.map(c => c.labelKey)).toEqual([
        'd3.serviceForm.layout.checkNames',
        'd3.serviceForm.layout.checkCategory',
        'd3.serviceForm.layout.checkKey',
        'd3.serviceForm.layout.checkBilling',
        'd3.serviceForm.layout.checkLogo',
      ]);
    });

    it('sends the chosen category key once one is picked', () => {
      component.pickCategory('Messaging');
      expect(component.canSubmit).toBeTrue();
      component.submit();
      expect(service.createCatalogItem).toHaveBeenCalledTimes(1);
      expect(service.createCatalogItem.calls.mostRecent().args[0].category).toBe('Messaging');
    });

    it('shows a refused category on the field (not the «تعديل البيانات» message) and blocks a resend of it', () => {
      service.createCatalogItem.and.returnValue(throwError(() => categoryError()));
      component.pickCategory('Calls');
      component.submit();

      expect(component.categoryRejected).toBeTrue();
      expect(component.serverError).toBe('');
      expect(component.submitting).toBeFalse();
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect(categoryCheck(component)?.ok).toBeFalse();
      expect(component.canSubmit).toBeFalse();

      // Re-picking the same one keeps the error; another category clears it.
      component.pickCategory('Calls');
      expect(component.categoryRejected).toBeTrue();
      component.pickCategory('Other');
      expect(component.categoryRejected).toBeFalse();
      expect(component.canSubmit).toBeTrue();
    });

    it('still shows other server errors in the usual place', () => {
      service.createCatalogItem.and.returnValue(throwError(() => new HttpErrorResponse({
        status: 400, error: { success: false, errorCode: 'VALIDATION_ERROR', message: 'رسالة الخادم', errors: [{ field: 'nameAr', message: 'x' }] },
      })));
      component.pickCategory('Other');
      component.submit();
      expect(component.categoryRejected).toBeFalse();
      expect(component.serverError).toBe('رسالة الخادم');
    });
  });

  describe('edit (unchanged)', () => {
    const item = (categoryLabel: string): SubscriptionCatalogItem => ({
      id: 7, key: 'smsGateway', nameAr: 'خدمة الرسائل', nameEn: 'SMS', descriptionAr: null, descriptionEn: null,
      categoryLabel, logoUrl: null, isAvailable: true, isActive: true, displayOrder: 3,
      billingModel: 'Paid', billingStyle: 'Package', hasSetupFee: false, setupFeePrice: null,
      hasTrial: false, trialDurationDays: null, trialTransactionCount: null,
    } as unknown as SubscriptionCatalogItem);

    it('does not require a category and has no category check (an empty one is resent as loaded)', () => {
      const component = setup({ mode: 'edit', item: item('') });
      expect(component.category).toBeNull();
      expect(component.categoryOk).toBeTrue();
      expect(categoryCheck(component)).toBeUndefined();
      expect(component.canSubmit).toBeTrue();
    });

    it('keeps the BUG-4156 «تعديل البيانات» message for a refused category on edit', () => {
      const component = setup({ mode: 'edit', item: item('تصنيف جديد') });
      service.updateCatalogItem.and.returnValue(throwError(() => categoryError()));
      component.submit();
      expect(component.categoryRejected).toBeFalse();
      expect(component.serverError).toBe('d3.subscriptionErrors.invalidCategory');
    });
  });

  describe('isCategoryValidationError', () => {
    it('matches a VALIDATION_ERROR on category only', () => {
      expect(isCategoryValidationError(categoryError())).toBeTrue();
      expect(isCategoryValidationError(new HttpErrorResponse({
        status: 400, error: { errorCode: 'VALIDATION_ERROR', errors: { Category: ['Invalid value.'] } },
      }))).toBeTrue();
      expect(isCategoryValidationError(new HttpErrorResponse({
        status: 400, error: { errorCode: 'VALIDATION_ERROR', errors: [{ field: 'nameAr', message: 'x' }] },
      }))).toBeFalse();
      expect(isCategoryValidationError(new HttpErrorResponse({ status: 500 }))).toBeFalse();
      expect(isCategoryValidationError(null)).toBeFalse();
    });

    it('leaves resolveSubscriptionError as it was', () => {
      TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
      expect(resolveSubscriptionError(categoryError(), TestBed.inject(TranslateService)))
        .toBe('d3.subscriptionErrors.invalidCategory');
    });
  });
});
