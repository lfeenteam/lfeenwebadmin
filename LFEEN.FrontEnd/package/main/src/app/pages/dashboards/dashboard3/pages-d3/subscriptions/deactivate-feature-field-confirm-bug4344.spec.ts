import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { OfferConfirmDialogData } from '../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { SubscriptionCatalogItem } from './interfaces/subscription.model';
import { SubscriptionServiceSettingsComponent } from './subscription-service-settings/subscription-service-settings.component';

/**
 * BUG-4344: «إخفاء الميزة» and «تعطيل الحقل» on subscriptions/settings/:key sent
 * POST features/{id}/deactivate (or the integration-field one) on the first click — no dialog,
 * no toast — although neither can be reactivated. Both now ask first, like retiring a period.
 */
describe('Confirm before hiding a feature or deactivating an integration field (BUG-4344)', () => {
  const service = {
    id: 3, key: 'smsGateway', displayOrder: 1, nameAr: 'الرسائل النصية القصيرة', nameEn: 'SMS',
    isActive: true, isAvailable: true, billingModel: 'Paid', billingStyle: 'Package', categoryLabel: 'الرسائل',
    rowVersion: 'v1', features: [],
  } as unknown as SubscriptionCatalogItem;

  const feature1 = { id: 1, subscriptionServiceId: 3, textAr: 'رسالة تأكيد تلقائية مع كل حجز جديد', textEn: 'Auto confirmation SMS', displayOrder: 1, isActive: true } as any;
  const feature2 = { id: 2, subscriptionServiceId: 3, textAr: 'تذكير قبل الوصول', textEn: 'Reminder before arrival', displayOrder: 2, isActive: true } as any;
  const field1 = { id: 11, subscriptionServiceId: 3, key: 'username', labelAr: 'اسم المستخدم', labelEn: 'Username', fieldType: 'Text', isRequired: true, isActive: true } as any;

  let api: jasmine.SpyObj<SubscriptionsService>;
  let dialog: jasmine.SpyObj<MatDialog>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let answers: boolean[];
  let opened: OfferConfirmDialogData[];
  let c: SubscriptionServiceSettingsComponent;

  const create = () => {
    const fixture = TestBed.createComponent(SubscriptionServiceSettingsComponent);
    fixture.detectChanges();
    c = fixture.componentInstance;
    expect(c.catalogItem?.id).toBe(3);
  };

  const permissions = signal<string[]>([]);
  const withPermissions = (list: string[]) => permissions.set(list);

  beforeEach(() => {
    api = jasmine.createSpyObj('SubscriptionsService', [
      'getCatalog', 'getPricing', 'getPeriodOptions', 'getServiceSubscribers', 'getIntegrationFields',
      'getFeatures', 'getTiers', 'deactivateFeature', 'deactivateIntegrationField', 'deactivatePeriodOption',
    ]);
    api.getCatalog.and.returnValue(of([service]));
    api.getPricing.and.returnValue(of([]));
    api.getPeriodOptions.and.returnValue(of([]));
    api.getIntegrationFields.and.returnValue(of([field1]));
    api.getFeatures.and.returnValue(of([feature1, feature2]));
    api.getTiers.and.returnValue(of([]));
    api.getServiceSubscribers.and.returnValue(of({ data: [], totalCount: 0, page: 1, nextpage: null, totalPages: 1 } as any));
    api.deactivateFeature.and.returnValue(of({}));
    api.deactivateIntegrationField.and.returnValue(of({}));
    api.deactivatePeriodOption.and.returnValue(of({}));

    answers = [];
    opened = [];
    dialog = jasmine.createSpyObj('MatDialog', ['open', 'closeAll']);
    dialog.open.and.callFake(((_c: unknown, config?: { data?: OfferConfirmDialogData }) => {
      opened.push(config?.data as OfferConfirmDialogData);
      const answer = answers.length ? answers.shift() : false;
      return { afterClosed: () => of(answer) } as any;
    }) as any);
    toastr = jasmine.createSpyObj('ToastrService', ['error', 'success', 'info']);
    permissions.set(['Subscriptions.View', 'Subscriptions.ManageCatalog']);

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: SubscriptionsService, useValue: api },
        { provide: MatDialog, useValue: dialog },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'smsGateway' })) } },
      ],
    });
    TestBed.overrideComponent(SubscriptionServiceSettingsComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).use('ar');
  });

  // ── Features ──
  it('hiding a feature opens a warning confirm naming the feature; cancel sends nothing and keeps it', () => {
    create();
    answers = [false];
    c.deactivateFeature(feature1);

    expect(opened.length).toBe(1);
    expect(opened[0].title).toBe('d3.serviceFeatures.deactivateTitle');
    expect(opened[0].message).toBe('d3.serviceFeatures.deactivateMessage');
    expect(opened[0].confirmLabel).toBe('d3.serviceFeatures.deactivate');
    expect(opened[0].tone).toBe('warning');
    expect(opened[0].messageParams).toEqual({ name: feature1.textAr });
    expect(api.deactivateFeature).not.toHaveBeenCalled();
    expect(c.features.map(f => f.id)).toEqual([1, 2]);
    expect(c.deactivatingFeatureId).toBeNull();
    expect(toastr.success).not.toHaveBeenCalled();
  });

  it('confirmed → the same POST as before, the feature leaves the list, and a success toast shows', () => {
    create();
    answers = [true];
    c.deactivateFeature(feature1);

    expect(api.deactivateFeature).toHaveBeenCalledOnceWith(1);
    expect(c.features.map(f => f.id)).toEqual([2]);
    expect(c.deactivatingFeatureId).toBeNull();
    expect(toastr.success).toHaveBeenCalledOnceWith('d3.serviceFeatures.deactivated');
  });

  it('confirmed but the API fails → the feature stays, an error toast shows, no success toast', () => {
    api.deactivateFeature.and.returnValue(throwError(() => ({ status: 500 })));
    create();
    answers = [true];
    c.deactivateFeature(feature1);

    expect(c.features.map(f => f.id)).toEqual([1, 2]);
    expect(c.deactivatingFeatureId).toBeNull();
    expect(toastr.error).toHaveBeenCalled();
    expect(toastr.success).not.toHaveBeenCalled();
  });

  it('without ManageCatalog nothing opens and nothing is sent', () => {
    withPermissions(['Subscriptions.View']);
    create();
    c.deactivateFeature(feature1);
    c.deactivateField(field1);

    expect(dialog.open).not.toHaveBeenCalled();
    expect(api.deactivateFeature).not.toHaveBeenCalled();
    expect(api.deactivateIntegrationField).not.toHaveBeenCalled();
  });

  // ── Integration fields ──
  it('deactivating a field opens a confirm naming the field; cancel sends nothing and keeps it', () => {
    create();
    answers = [false];
    c.deactivateField(field1);

    expect(opened.length).toBe(1);
    expect(opened[0].title).toBe('d3.subscriptions.serviceSettings.integration.deactivateTitle');
    expect(opened[0].message).toBe('d3.subscriptions.serviceSettings.integration.deactivateMessage');
    expect(opened[0].confirmLabel).toBe('d3.subscriptions.serviceSettings.integration.deactivate');
    expect(opened[0].messageParams).toEqual({ name: field1.labelAr });
    expect(api.deactivateIntegrationField).not.toHaveBeenCalled();
    expect(c.integrationFields.map(f => f.id)).toEqual([11]);
  });

  it('confirmed → the same POST as before, the field leaves the list, and a success toast shows', () => {
    create();
    answers = [true];
    c.deactivateField(field1);

    expect(api.deactivateIntegrationField).toHaveBeenCalledOnceWith(11);
    expect(c.integrationFields.length).toBe(0);
    expect(c.deactivatingFieldId).toBeNull();
    expect(toastr.success).toHaveBeenCalledOnceWith('d3.subscriptions.serviceSettings.integration.deactivated');
  });

  // ── Unchanged ──
  it('unchanged: retiring a period still asks with its own texts', () => {
    withPermissions(['Subscriptions.View', 'Subscriptions.ManagePricing']);
    create();
    answers = [false];
    c.deactivatePeriodOption({ id: 5 } as any);

    expect(opened[0].title).toBe('d3.periodOption.deactivateTitle');
    expect(api.deactivatePeriodOption).not.toHaveBeenCalled();
  });
});
