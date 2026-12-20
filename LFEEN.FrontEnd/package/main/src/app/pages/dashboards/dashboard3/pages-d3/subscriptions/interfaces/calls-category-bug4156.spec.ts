import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { ServiceFormDialogComponent } from '../service-form-dialog/service-form-dialog.component';
import { buildCatalogUpdate } from './catalog-update.util';
import { SUBSCRIPTION_CATEGORY_KEYS, categoryKeyFromLabel, serviceVisual } from './service-visual.util';
import { resolveSubscriptionError } from './subscription-error.util';
import { SubscriptionCatalogItem } from './subscription.model';

/**
 * BUG-4156: on /ar the catalog labels the Calls category «المكالمات». It wasn't a known key, so every
 * PUT /catalog/{id} for «خدمة المكالمات» sent "category":"المكالمات" and came back 400 «Invalid value.».
 */
describe('Calls subscription category (BUG-4156)', () => {
  const item = (categoryLabel: string): SubscriptionCatalogItem => ({
    id: 12, key: 'ivrCalls', nameAr: 'خدمة المكالمات', nameEn: 'Call Service',
    descriptionAr: null, descriptionEn: null, categoryLabel, logoUrl: null,
    isAvailable: true, isActive: true, displayOrder: 12,
    billingModel: 'Paid', billingStyle: 'Package',
    hasSetupFee: false, setupFeePrice: null, hasTrial: false, trialDurationDays: null, trialTransactionCount: null,
    rowVersion: 'AAAAAAADjA8=',
  } as unknown as SubscriptionCatalogItem);

  describe('label → key', () => {
    it('maps the Arabic and English labels and the raw key to Calls', () => {
      expect(categoryKeyFromLabel('المكالمات')).toBe('Calls');
      expect(categoryKeyFromLabel(' المكالمات ')).toBe('Calls');
      expect(categoryKeyFromLabel('Calls')).toBe('Calls');
      expect(categoryKeyFromLabel('calls')).toBe('Calls');
    });

    it('lists Calls as a category, keeping «Other» last and the existing ones unchanged', () => {
      expect([...SUBSCRIPTION_CATEGORY_KEYS]).toEqual(
        ['Compliance', 'SmartLock', 'GovernmentPlatform', 'Maps', 'ChannelManager', 'Messaging', 'Erp', 'Payments', 'Calls', 'Other'],
      );
    });

    it('still maps the other categories as before', () => {
      expect(categoryKeyFromLabel('المراسلة')).toBe('Messaging');
      expect(categoryKeyFromLabel('منصة حكومية')).toBe('GovernmentPlatform');
      expect(categoryKeyFromLabel('أخرى')).toBe('Other');
      expect(categoryKeyFromLabel('Tax compliance')).toBe('Compliance');
      expect(categoryKeyFromLabel('تصنيف غير معروف')).toBeNull();
    });

    it('gives Calls its own icon instead of the «Other» one', () => {
      expect(serviceVisual('ivrCalls', 'المكالمات').icon).toBe('phone-call');
    });
  });

  describe('PUT /catalog body', () => {
    it('sends the raw key for the Arabic label (edit, toggle and service settings all build it here)', () => {
      expect(buildCatalogUpdate(item('المكالمات')).category).toBe('Calls');
      expect(buildCatalogUpdate(item('المكالمات'), { isActive: false }).category).toBe('Calls');
      expect(buildCatalogUpdate(item('Calls')).category).toBe('Calls');
    });

    it('still resends an unknown label unchanged rather than wiping the category', () => {
      expect(buildCatalogUpdate(item('تصنيف جديد')).category).toBe('تصنيف جديد');
    });
  });

  describe('edit dialog', () => {
    let service: jasmine.SpyObj<SubscriptionsService>;
    let component: ServiceFormDialogComponent;

    beforeEach(() => {
      service = jasmine.createSpyObj<SubscriptionsService>('SubscriptionsService', ['createCatalogItem', 'updateCatalogItem']);
      service.updateCatalogItem.and.returnValue(of({} as any));
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
          { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER }) },
          { provide: MAT_DIALOG_DATA, useValue: { mode: 'edit', item: item('المكالمات') } },
          { provide: SubscriptionsService, useValue: service },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning']) },
        ],
      });
      component = TestBed.runInInjectionContext(
        () => new ServiceFormDialogComponent(TestBed.inject(MatDialogRef) as any, TestBed.inject(MAT_DIALOG_DATA)),
      );
    });

    it('selects Calls instead of showing an extra unknown chip', () => {
      expect(component.category).toBe('Calls');
      expect(component.unknownCategoryLabel).toBeNull();
      expect(component.categories).toContain('Calls');
    });

    it('saves with "category":"Calls"', () => {
      component.nameEn = 'Call Service 2';
      component.submit();
      expect(service.updateCatalogItem).toHaveBeenCalledTimes(1);
      const [id, body] = service.updateCatalogItem.calls.mostRecent().args;
      expect(id).toBe(12);
      expect(body.category).toBe('Calls');
      expect(body.nameEn).toBe('Call Service 2');
    });
  });

  describe('error message', () => {
    let translate: TranslateService;

    beforeEach(() => {
      TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
      translate = TestBed.inject(TranslateService);
    });

    const validation = (error: object) =>
      new HttpErrorResponse({ status: 400, error: { success: false, errorCode: 'VALIDATION_ERROR', message: 'Invalid value.', ...error } });

    it('explains a refused category instead of the English «Invalid value.»', () => {
      expect(resolveSubscriptionError(validation({ errors: [{ field: 'category', message: 'Invalid value.' }] }), translate))
        .toBe('d3.subscriptionErrors.invalidCategory');
      expect(resolveSubscriptionError(validation({ errors: [{ field: 'Request.Category', message: 'Invalid value.' }] }), translate))
        .toBe('d3.subscriptionErrors.invalidCategory');
      expect(resolveSubscriptionError(validation({ errors: { Category: ['Invalid value.'] } }), translate))
        .toBe('d3.subscriptionErrors.invalidCategory');
    });

    it('keeps the server message for a VALIDATION_ERROR on any other field', () => {
      const err = validation({ message: 'الاسم بالعربي يجب ألا يتجاوز 100 حرف.', errors: [{ field: 'nameAr', message: 'x' }] });
      expect(resolveSubscriptionError(err, translate)).toBe('الاسم بالعربي يجب ألا يتجاوز 100 حرف.');
    });

    it('keeps the server message when no field is named', () => {
      expect(resolveSubscriptionError(validation({ message: 'رسالة الخادم' }), translate)).toBe('رسالة الخادم');
    });
  });
});
