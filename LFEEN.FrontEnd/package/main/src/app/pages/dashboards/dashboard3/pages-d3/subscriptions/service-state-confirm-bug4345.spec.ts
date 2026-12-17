import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { OfferConfirmDialogData } from '../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import {
  activeSubscriberCount,
  stateChangeDialogData,
  stateChangeNeedsConfirm,
} from './interfaces/service-state-confirm.util';
import { SubscriptionCatalogItem } from './interfaces/subscription.model';
import { SubscriptionServiceSettingsComponent } from './subscription-service-settings/subscription-service-settings.component';
import { SubscriptionSettingsComponent } from './subscription-settings/subscription-settings.component';

/**
 * BUG-4345: stopping or suspending a whole subscription service (the card switch, or «إيقاف نهائي» /
 * «تعليق مؤقت» + Save on the service page) sent PUT /catalog/{id} at once, with no confirmation —
 * and the service then disappears from every merchant's subscriptions page, its 4 active SMS
 * subscribers included. Every path that sends a stricter state now asks first, with the count.
 */
describe('Confirm before stopping / suspending a subscription service (BUG-4345)', () => {
  const STATE_KEY = 'd3.subscriptions.serviceSettings.stateChange.';

  const sms = (over: Partial<SubscriptionCatalogItem> = {}): SubscriptionCatalogItem => ({
    id: 7, key: 'smsGateway', displayOrder: 1, nameAr: 'الرسائل النصية القصيرة', nameEn: 'SMS',
    isActive: true, isAvailable: true, billingModel: 'Paid', billingStyle: 'Package', categoryLabel: 'المراسلة',
    rowVersion: 'v1', features: [],
    ...over,
  } as SubscriptionCatalogItem);

  // GET api/subscriptions/7/subscribers on test: 4 lines, all Active (one Expired added to show it isn't counted).
  const subscribersPage = () => of({
    data: [
      { status: 'Active', merchantName: 'Mock Success Name' }, { status: 'Active', merchantName: 'ابو مراد2' },
      { status: 'Active', merchantName: 'خالد' }, { status: 'Active', merchantName: 'لفين' },
      { status: 'Expired', merchantName: 'قديم' },
    ],
    totalCount: 5, page: 1, nextpage: null, totalPages: 1,
  } as any);

  let api: jasmine.SpyObj<SubscriptionsService>;
  let dialog: jasmine.SpyObj<MatDialog>;
  /** What the admin answers in each confirm dialog, in order. */
  let answers: boolean[];
  let opened: OfferConfirmDialogData[];

  const stateDialogs = () => opened.filter(d => d?.title?.startsWith(STATE_KEY));

  beforeEach(() => {
    api = jasmine.createSpyObj('SubscriptionsService', [
      'getCatalog', 'getPricing', 'getPeriodOptions', 'getServiceSubscribers', 'updateCatalogItem',
      'getIntegrationFields', 'getFeatures', 'getTiers', 'setPricing',
    ]);
    api.getCatalog.and.returnValue(of([sms()]));
    api.getPricing.and.returnValue(of([]));
    api.getPeriodOptions.and.returnValue(of([]));
    api.getIntegrationFields.and.returnValue(of([]));
    api.getFeatures.and.returnValue(of([]));
    api.getTiers.and.returnValue(of([]));
    api.getServiceSubscribers.and.callFake(subscribersPage);
    api.updateCatalogItem.and.callFake((_id: number, body: any) => of({ ...sms(), ...body, rowVersion: 'v2' }));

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
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: 'smsGateway' })) } },
      ],
    });
    // Only the behaviour is under test: no template.
    TestBed.overrideComponent(SubscriptionSettingsComponent, { set: { template: '', imports: [] } });
    TestBed.overrideComponent(SubscriptionServiceSettingsComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).use('ar');
  });

  describe('which changes are asked about', () => {
    it('asks only when moving to a stricter state', () => {
      expect(stateChangeNeedsConfirm('active', 'stopped')).toBeTrue();
      expect(stateChangeNeedsConfirm('active', 'suspended')).toBeTrue();
      expect(stateChangeNeedsConfirm('suspended', 'stopped')).toBeTrue();
      // Back to a lighter state, or no change — no dialog.
      expect(stateChangeNeedsConfirm('stopped', 'active')).toBeFalse();
      expect(stateChangeNeedsConfirm('stopped', 'suspended')).toBeFalse();
      expect(stateChangeNeedsConfirm('suspended', 'active')).toBeFalse();
      expect(stateChangeNeedsConfirm('active', 'active')).toBeFalse();
    });

    it('counts only active lines (4 of the 5 returned)', done => {
      activeSubscriberCount(api, 7).subscribe(count => {
        expect(count).toBe(4);
        expect(api.getServiceSubscribers).toHaveBeenCalledWith(7, { pageNumber: 1, pageSize: 100 });
        done();
      });
    });

    it('leaves the count out when it cannot be complete (more pages) or the request fails', done => {
      api.getServiceSubscribers.and.returnValue(of({ data: [{ status: 'Active' }], totalCount: 250, page: 1, nextpage: 2, totalPages: 3 } as any));
      activeSubscriberCount(api, 7).subscribe(paged => {
        expect(paged).toBeNull();
        api.getServiceSubscribers.and.returnValue(throwError(() => ({ status: 500 })));
        activeSubscriberCount(api, 7).subscribe(failed => {
          expect(failed).toBeNull();
          done();
        });
      });
    });

    it('builds the stop / suspend text with the name and count, or the no-count variant', () => {
      const stop = stateChangeDialogData('stopped', 'SMS', 4, 'en');
      expect(stop.message).toBe(STATE_KEY + 'stopMessage');
      expect(stop.messageParams).toEqual({ name: 'SMS', count: '4' });
      expect(stop.confirmLabel).toBe(STATE_KEY + 'stopConfirm');
      expect(stop.tone).toBe('danger');

      const suspend = stateChangeDialogData('suspended', 'SMS', null, 'en');
      expect(suspend.message).toBe(STATE_KEY + 'suspendMessageNoCount');
      expect(suspend.tone).toBe('warning');
    });
  });

  /**
   * Since BUG-4346 (deploy-api 3997c2198) a suspended service (isActive, !isAvailable) stays visible
   * to its current subscribers — no new subscription or renewal — and is hidden from other merchants.
   * The suspend text must say that; the stop text (isActive=false) still says everyone loses it.
   */
  describe('dialog text matches what the core does', () => {
    const texts = async (lang: 'ar' | 'en') =>
      (await (await fetch(`/assets/i18n/${lang}.json`)).json()).d3.subscriptions.serviceSettings.stateChange;

    it('ar: suspend keeps current subscribers, stop removes it for everyone', async () => {
      const t = await texts('ar');
      for (const key of ['suspendMessage', 'suspendMessageNoCount']) {
        expect(t[key]).toContain('تجديدات');
        expect(t[key]).toContain('ويظل المشتركون الحاليون يرونها');
        expect(t[key]).not.toContain('بمن فيهم المشتركون الحاليون');
      }
      expect(t.suspendMessage).toContain('{{count}}');
      expect(t.stopMessage).toContain('بمن فيهم المشتركون الحاليون');
    });

    it('en: the same meaning', async () => {
      const t = await texts('en');
      for (const key of ['suspendMessage', 'suspendMessageNoCount']) {
        expect(t[key]).toContain('renewals');
        expect(t[key]).toContain('Current subscribers keep seeing it');
        expect(t[key]).not.toContain('current subscribers included');
      }
      expect(t.suspendMessage).toContain('{{count}}');
      expect(t.stopMessage).toContain('current subscribers included');
    });
  });

  describe('services list — the card switch', () => {
    let c: SubscriptionSettingsComponent;

    beforeEach(() => {
      const fixture = TestBed.createComponent(SubscriptionSettingsComponent);
      fixture.detectChanges();
      c = fixture.componentInstance;
    });

    it('switching off asks first, with the name and 4 subscribers; cancel sends nothing', () => {
      answers = [false];
      c.toggleActive(c.offers[0]);

      expect(stateDialogs().length).toBe(1);
      expect(stateDialogs()[0].message).toBe(STATE_KEY + 'stopMessage');
      expect(stateDialogs()[0].messageParams).toEqual(jasmine.objectContaining({ name: 'الرسائل النصية القصيرة' }));
      expect(api.updateCatalogItem).not.toHaveBeenCalled();
      expect(c.offers[0].active).toBeTrue();
      expect(c.togglingId).toBeNull(); // the switch works again after a cancel
    });

    it('confirm sends the same PUT as before (isActive:false)', () => {
      answers = [true];
      c.toggleActive(c.offers[0]);

      expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
      const [id, body] = api.updateCatalogItem.calls.mostRecent().args;
      expect(id).toBe(7);
      expect(body.isActive).toBeFalse();
      expect(c.offers[0].active).toBeFalse();
    });

    it('focus: the switch stays enabled while the dialog is open (so Esc / Cancel can return focus to it)', () => {
      const closed = new Subject<boolean>();
      dialog.open.and.returnValue({ afterClosed: () => closed } as any);
      c.toggleActive(c.offers[0]);

      expect(c.togglingId).toBeNull();          // what the template disables on
      expect(c.confirmingId).toBe('smsGateway');

      c.toggleActive(c.offers[0]);              // a second click while it's open
      expect(dialog.open).toHaveBeenCalledTimes(1);

      closed.next(false);
      expect(c.confirmingId).toBeNull();
      expect(api.updateCatalogItem).not.toHaveBeenCalled();
    });

    it('unchanged: switching a stopped service back on is not asked about', () => {
      api.getCatalog.and.returnValue(of([sms({ isActive: false })]));
      c.loadCatalog();
      c.toggleActive(c.offers[0]);

      expect(stateDialogs().length).toBe(0);
      expect(api.updateCatalogItem.calls.mostRecent().args[1].isActive).toBeTrue();
    });
  });

  describe('service page — Save and «add a price»', () => {
    let c: SubscriptionServiceSettingsComponent;

    beforeEach(() => {
      const fixture = TestBed.createComponent(SubscriptionServiceSettingsComponent);
      fixture.detectChanges();
      c = fixture.componentInstance;
      expect(c.catalogItem?.id).toBe(7);
    });

    it('«إيقاف نهائي» + Save asks first; cancel sends nothing and keeps the choice', () => {
      c.pickState('stopped');
      answers = [false];
      c.saveSettings();

      expect(stateDialogs().length).toBe(1);
      expect(stateDialogs()[0].message).toBe(STATE_KEY + 'stopMessage');
      expect(api.updateCatalogItem).not.toHaveBeenCalled();
      expect(c.serviceState).toBe('stopped');
      expect(c.confirmingState).toBeFalse();
    });

    it('«إيقاف نهائي» + Save, confirmed → PUT isActive:false', () => {
      c.pickState('stopped');
      answers = [true];
      c.saveSettings();

      expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
      expect(api.updateCatalogItem.calls.mostRecent().args[1].isActive).toBeFalse();
    });

    it('«تعليق مؤقت» + Save asks with the suspend text', () => {
      c.pickState('suspended');
      answers = [true];
      c.saveSettings();

      expect(stateDialogs()[0].message).toBe(STATE_KEY + 'suspendMessage');
      const body = api.updateCatalogItem.calls.mostRecent().args[1];
      expect(body.isActive).toBeTrue();
      expect(body.isAvailable).toBeFalse();
    });

    it('the hidden path: a picked stop is not saved through «add a period option» without asking', () => {
      c.pickState('stopped');
      c.billing = { ...c.billing, billingStyle: 'Transaction' }; // makes «add» save the catalog first
      answers = [false];
      c.openPeriodOption();

      expect(stateDialogs().length).toBe(1);
      expect(api.updateCatalogItem).not.toHaveBeenCalled();
    });

    it('focus: Save is held in code, not disabled, while the dialog is open; a second Save does nothing', () => {
      const closed = new Subject<boolean>();
      dialog.open.and.returnValue({ afterClosed: () => closed } as any);
      c.pickState('stopped');
      c.saveSettings();

      expect(c.saving).toBeFalse();             // the only flag the Save button is disabled on
      expect(c.confirmingState).toBeTrue();

      c.saveSettings();
      c.openPeriodOption();
      expect(dialog.open).toHaveBeenCalledTimes(1);

      closed.next(true);
      expect(c.confirmingState).toBeFalse();
      expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
    });

    it('unchanged: Save with no state change opens no state dialog', () => {
      c.billing = { ...c.billing, hasTrial: true, trialDurationDays: 7 };
      c.saveSettings();

      expect(stateDialogs().length).toBe(0);
      expect(api.updateCatalogItem).toHaveBeenCalledTimes(1);
    });

    it('unchanged: bringing a stopped service back is not asked about', () => {
      api.getCatalog.and.returnValue(of([sms({ isActive: false })]));
      c.load();
      c.pickState('active');
      c.saveSettings();

      expect(stateDialogs().length).toBe(0);
      expect(api.updateCatalogItem.calls.mostRecent().args[1].isActive).toBeTrue();
    });
  });
});
