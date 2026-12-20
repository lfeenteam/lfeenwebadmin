import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { OfferConfirmDialogData } from '../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { SubscriptionCatalogItem } from './interfaces/subscription.model';
import { SubscriptionServiceSettingsComponent } from './subscription-service-settings/subscription-service-settings.component';

/**
 * BUG-4352: switching a Free service to Paid on subscriptions/settings/:key sent PUT /catalog/{id}
 * at once, with no dialog — the admin could think the current free subscribers would now be charged.
 * It now asks first with billingChange.toPaid, like the switch to Free (toFree) already did.
 */
describe('Confirm before switching a service from Free to Paid (BUG-4352)', () => {
  const KEY = 'd3.subscriptions.serviceSettings.billingChange.';

  const service = (over: Partial<SubscriptionCatalogItem> = {}): SubscriptionCatalogItem => ({
    id: 8, key: 'channelManager', displayOrder: 1, nameAr: 'مدير القنوات', nameEn: 'Channel Manager',
    isActive: true, isAvailable: true, billingModel: 'Free', billingStyle: null, categoryLabel: 'التكامل',
    rowVersion: 'v1', features: [],
    ...over,
  } as SubscriptionCatalogItem);

  let api: jasmine.SpyObj<SubscriptionsService>;
  let dialog: jasmine.SpyObj<MatDialog>;
  /** What the admin answers in each dialog, in order. */
  let answers: boolean[];
  let opened: OfferConfirmDialogData[];
  let c: SubscriptionServiceSettingsComponent;

  const billingDialogs = () => opened.filter(d => d?.title === KEY + 'title');

  const create = (item: SubscriptionCatalogItem) => {
    api.getCatalog.and.returnValue(of([item]));
    const fixture = TestBed.createComponent(SubscriptionServiceSettingsComponent);
    fixture.detectChanges();
    c = fixture.componentInstance;
    expect(c.catalogItem?.id).toBe(8);
  };

  beforeEach(() => {
    api = jasmine.createSpyObj('SubscriptionsService', [
      'getCatalog', 'getPricing', 'getPeriodOptions', 'getServiceSubscribers', 'updateCatalogItem',
      'getIntegrationFields', 'getFeatures', 'getTiers', 'setPricing',
    ]);
    api.getPricing.and.returnValue(of([]));
    api.getPeriodOptions.and.returnValue(of([]));
    api.getIntegrationFields.and.returnValue(of([]));
    api.getFeatures.and.returnValue(of([]));
    api.getTiers.and.returnValue(of([]));
    api.getServiceSubscribers.and.returnValue(of({ data: [], totalCount: 0, page: 1, nextpage: null, totalPages: 1 } as any));
    api.updateCatalogItem.and.callFake((_id: number, body: any) => of({ ...service(), ...body, rowVersion: 'v2' }));

    answers = [];
    opened = [];
    dialog = jasmine.createSpyObj('MatDialog', ['open', 'closeAll']);
    dialog.open.and.callFake(((_c: unknown, config?: { data?: OfferConfirmDialogData }) => {
      opened.push(config?.data as OfferConfirmDialogData);
      const answer = answers.length ? answers.shift() : false;
      return { afterClosed: () => of(answer) } as any;
    }) as any);

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: SubscriptionsService, useValue: api },
        { provide: MatDialog, useValue: dialog },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success', 'info']) },
        { provide: LoginService, useValue: { permissions: signal(['Subscriptions.ManageCatalog', 'Subscriptions.ManagePricing']) } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'channelManager' })) } },
      ],
    });
    // Only the behaviour is under test: no template.
    TestBed.overrideComponent(SubscriptionServiceSettingsComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).use('ar');
  });

  it('Free → Paid + Save asks first with the toPaid text; cancel sends nothing and keeps the choice', () => {
    create(service());
    c.billing = { ...c.billing, billingModel: 'Paid', billingStyle: 'Package' };
    answers = [false];
    c.saveSettings();

    expect(billingDialogs().length).toBe(1);
    expect(billingDialogs()[0].message).toBe(KEY + 'toPaid');
    expect(billingDialogs()[0].confirmLabel).toBe(KEY + 'confirm');
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
    expect(c.billing.billingModel).toBe('Paid');
  });

  it('Free → Paid + Save, confirmed → the same PUT as before (billingModel:"Paid", style Package)', () => {
    create(service());
    c.billing = { ...c.billing, billingModel: 'Paid', billingStyle: 'Package' };
    answers = [true];
    c.saveSettings();

    expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
    const [id, body] = api.updateCatalogItem.calls.mostRecent().args;
    expect(id).toBe(8);
    expect(body.billingModel).toBe('Paid');
    expect(body.billingStyle).toBe('Package');
  });

  it('BuiltIn → Paid asks with the same toPaid text', () => {
    create(service({ billingModel: 'BuiltIn' }));
    c.billing = { ...c.billing, billingModel: 'Paid', billingStyle: 'Package' };
    answers = [false];
    c.saveSettings();

    expect(billingDialogs()[0].message).toBe(KEY + 'toPaid');
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
  });

  it('the «add a price» path also asks before it saves the switch to Paid', () => {
    create(service());
    c.billing = { ...c.billing, billingModel: 'Paid', billingStyle: 'Transaction' };
    answers = [false];
    c.openPeriodOption();

    expect(billingDialogs().length).toBe(1);
    expect(billingDialogs()[0].message).toBe(KEY + 'toPaid');
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
  });

  it('unchanged: Paid → Free still asks with toFree', () => {
    create(service({ billingModel: 'Paid', billingStyle: 'Package' }));
    c.billing = { ...c.billing, billingModel: 'Free', billingStyle: null };
    answers = [false];
    c.saveSettings();

    expect(billingDialogs()[0].message).toBe(KEY + 'toFree');
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
  });

  it('unchanged: Free → BuiltIn still asks with other', () => {
    create(service());
    c.billing = { ...c.billing, billingModel: 'BuiltIn' };
    answers = [false];
    c.saveSettings();

    expect(billingDialogs()[0].message).toBe(KEY + 'other');
  });

  it('unchanged: a Paid service saved without changing its type opens no type dialog', () => {
    create(service({ billingModel: 'Paid', billingStyle: 'Package' }));
    c.billing = { ...c.billing, hasTrial: true, trialDurationDays: 7 };
    c.saveSettings();

    expect(billingDialogs().length).toBe(0);
    expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
    expect(api.updateCatalogItem.calls.mostRecent().args[1].billingModel).toBeNull();
  });
});
