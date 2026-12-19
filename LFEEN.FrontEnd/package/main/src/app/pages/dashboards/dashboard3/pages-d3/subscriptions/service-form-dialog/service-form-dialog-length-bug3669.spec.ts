import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { atLengthLimit, resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { SERVICE_FORM_LIMITS, ServiceFormDialogComponent } from './service-form-dialog.component';

/**
 * BUG-3669: a name / description longer than its column (nvarchar 200 / 1000) used to reach
 * SaveChanges and come back as «حدث خطأ في الخادم». The form now refuses it before sending.
 */
describe('ServiceFormDialogComponent — name/description length (BUG-3669)', () => {
  let service: jasmine.SpyObj<SubscriptionsService>;
  let component: ServiceFormDialogComponent;

  beforeEach(() => {
    service = jasmine.createSpyObj<SubscriptionsService>('SubscriptionsService', ['createCatalogItem', 'updateCatalogItem']);
    service.createCatalogItem.and.returnValue(of({} as any));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER }) },
        { provide: MAT_DIALOG_DATA, useValue: { mode: 'create' } },
        { provide: SubscriptionsService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning']) },
      ],
    });
    component = TestBed.runInInjectionContext(
      () => new ServiceFormDialogComponent(TestBed.inject(MatDialogRef) as any, TestBed.inject(MAT_DIALOG_DATA)),
    );
    component.key = 'myService';
    component.nameAr = 'خدمة';
    component.nameEn = 'Service';
    component.category = 'Other'; // required on create (BUG-4347)
    component.billing = { ...component.billing, billingModel: 'Free' };
  });

  it('uses the database column sizes', () => {
    expect(SERVICE_FORM_LIMITS.nameMax).toBe(200);
    expect(SERVICE_FORM_LIMITS.descriptionMax).toBe(1000);
  });

  it('accepts names of exactly 200 and descriptions of exactly 1000 characters', () => {
    component.nameAr = 'ا'.repeat(200);
    component.nameEn = 'a'.repeat(200);
    component.descriptionAr = 'و'.repeat(1000);
    component.descriptionEn = 'd'.repeat(1000);
    expect(component.canSubmit).toBeTrue();
    component.submit();
    expect(service.createCatalogItem).toHaveBeenCalled();
  });

  it('refuses a 201-character name and does not send it', () => {
    component.nameAr = 'ا'.repeat(201);
    expect(component.namesOk).toBeFalse();
    expect(component.canSubmit).toBeFalse();
    expect(component.checks.find(c => c.labelKey === 'd3.serviceForm.layout.checkNames')!.ok).toBeFalse();
    component.submit();
    expect(service.createCatalogItem).not.toHaveBeenCalled();
  });

  it('refuses a 1001-character description and does not send it', () => {
    component.descriptionEn = 'd'.repeat(1001);
    expect(component.descriptionsOk).toBeFalse();
    expect(component.canSubmit).toBeFalse();
    component.submit();
    expect(service.createCatalogItem).not.toHaveBeenCalled();
  });

  it('still allows empty descriptions and still requires both names', () => {
    expect(component.canSubmit).toBeTrue();
    component.nameEn = '   ';
    expect(component.canSubmit).toBeFalse();
  });
});

describe('subscription-error.util (BUG-3669)', () => {
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
  });

  it('atLengthLimit is true only from the limit on', () => {
    expect(atLengthLimit('a'.repeat(99), 100)).toBeFalse();
    expect(atLengthLimit('a'.repeat(100), 100)).toBeTrue();
    expect(atLengthLimit(null, 100)).toBeFalse();
    expect(atLengthLimit(undefined, 100)).toBeFalse();
  });

  it('shows a connection message for status 0, not a server error', () => {
    expect(resolveSubscriptionError(new HttpErrorResponse({ status: 0 }), translate)).toBe('d3.subscriptionErrors.offline');
  });

  it('keeps the server-error message for a 500', () => {
    expect(resolveSubscriptionError(new HttpErrorResponse({ status: 500 }), translate)).toBe('d3.subscriptionErrors.network');
  });

  it('shows the server message of a 400 VALIDATION_ERROR (the backend names the limit)', () => {
    const err = new HttpErrorResponse({
      status: 400,
      error: { success: false, errorCode: 'VALIDATION_ERROR', message: 'الاسم بالعربي يجب ألا يتجاوز 100 حرف.' },
    });
    expect(resolveSubscriptionError(err, translate)).toBe('الاسم بالعربي يجب ألا يتجاوز 100 حرف.');
  });
});
