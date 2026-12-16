import { signal } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from '../../services/login/login.service';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { MerchantSubscription } from './interfaces/subscription.model';
import { SubscriptionDiscountCodesComponent } from './subscription-discount-codes/subscription-discount-codes.component';
import { SubscriptionManagementComponent } from './subscription-management/subscription-management.component';
import { SubscriptionSettingsComponent } from './subscription-settings/subscription-settings.component';

/**
 * BUG-4155: after ar → en from the header (no reload), these pages kept the API's Arabic text
 * (category, plan, status, service names, Arabic dates) until a reload. They now fetch again
 * on a language switch — with the new Accept-Language — and only then.
 */
describe('Subscriptions pages follow a language switch (BUG-4155)', () => {
  let api: jasmine.SpyObj<SubscriptionsService>;
  let translate: TranslateService;
  let core: CoreService;
  /** The language AuthInterceptor would have sent (CoreService) for each list request. */
  let sentLangs: string[];

  /** What the header does: translate.use() first, CoreService right after. */
  const switchFromHeader = (lang: string) => {
    translate.use(lang);
    core.setOptions({ language: lang, dir: lang === 'ar' ? 'rtl' : 'ltr' });
  };

  const merchant = (id: string, category: string): MerchantSubscription => ({
    accountId: id, merchantName: id, merchantCategory: category, overallStatus: 'Active', services: [],
  } as MerchantSubscription);

  beforeEach(() => {
    api = jasmine.createSpyObj('SubscriptionsService', [
      'getOverview', 'getMerchantSubscriptions', 'getCatalog', 'getPricing', 'getPeriodOptions', 'getDiscountCodes',
    ]);
    sentLangs = [];
    const page = (category: string) => ({ data: [merchant('a1', category), merchant('a2', category)], totalCount: 2, totalPages: 1 });
    api.getOverview.and.returnValue(of({} as any));
    api.getMerchantSubscriptions.and.callFake(() => {
      sentLangs.push(core.getLanguage());
      return of(page(core.getLanguage() === 'en' ? 'Hotels' : 'فنادق') as any);
    });
    api.getCatalog.and.callFake(() => {
      sentLangs.push(core.getLanguage());
      return of([{ id: 1, key: 'smsGateway', displayOrder: 1, nameAr: 'الرسائل', nameEn: 'SMS', isActive: true, isAvailable: true,
        categoryLabel: core.getLanguage() === 'en' ? 'Messaging' : 'المراسلة' }] as any);
    });
    api.getPricing.and.returnValue(of([]));
    api.getPeriodOptions.and.returnValue(of([]));
    api.getDiscountCodes.and.callFake(() => {
      sentLangs.push(core.getLanguage());
      return of([{ id: 7, code: 'WELCOME', subscriptionServiceId: 1, discountType: 'Percentage', redemptionCount: 0,
        serviceName: core.getLanguage() === 'en' ? 'Channel manager' : 'مدير القنوات', isActive: true }] as any);
    });

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: SubscriptionsService, useValue: api },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
        { provide: MatDialog, useValue: jasmine.createSpyObj('MatDialog', ['open']) },
        { provide: LoginService, useValue: { permissions: signal<string[]>([]) } },
      ],
    });
    // Only the data flow is under test: no template.
    TestBed.overrideComponent(SubscriptionSettingsComponent, { set: { template: '', imports: [] } });
    TestBed.overrideComponent(SubscriptionDiscountCodesComponent, { set: { template: '', imports: [] } });

    translate = TestBed.inject(TranslateService);
    core = TestBed.inject(CoreService);
    core.setOptions({ language: 'ar', dir: 'rtl' });
    translate.use('ar');
  });

  describe('subscriptions management', () => {
    let component: SubscriptionManagementComponent;

    beforeEach(() => {
      component = TestBed.runInInjectionContext(() => new SubscriptionManagementComponent());
      component.ngOnInit();
    });

    it('fetches the list again in the new language, keeping the page and the open facility', fakeAsync(() => {
      expect(component.accounts[0].category).toBe('فنادق');
      component.select(component.accounts[1]);

      switchFromHeader('en');
      tick(0);

      expect(api.getMerchantSubscriptions).toHaveBeenCalledTimes(2);
      expect(sentLangs).toEqual(['ar', 'en']); // never re-asked with the old Accept-Language
      expect(component.accounts[0].category).toBe('Hotels');
      expect(component.expandedId).toBe('a2');
      // The stat cards are numbers only: not fetched again.
      expect(api.getOverview).toHaveBeenCalledTimes(1);
    }));

    it('unchanged: a retry / page change still starts with no facility open', () => {
      component.select(component.accounts[1]);
      component.loadPage();
      expect(component.expandedId).toBeNull();
    });

    it('no refetch when the language did not change', fakeAsync(() => {
      translate.onLangChange.emit({ lang: 'ar', translations: {} });
      tick(0);
      expect(api.getMerchantSubscriptions).toHaveBeenCalledTimes(1);
    }));
  });

  it('services settings: the category follows the switch', fakeAsync(() => {
    const fixture = TestBed.createComponent(SubscriptionSettingsComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.categoryOf(c.offers[0])).toBe('المراسلة');

    switchFromHeader('en');
    tick(0);

    expect(api.getCatalog).toHaveBeenCalledTimes(2);
    expect(sentLangs).toEqual(['ar', 'en']);
    expect(c.categoryOf(c.offers[0])).toBe('Messaging');
    expect(c.offerName(c.offers[0])).toBe('SMS');
    fixture.destroy();
  }));

  it('discount codes: the service name follows the switch', fakeAsync(() => {
    const fixture = TestBed.createComponent(SubscriptionDiscountCodesComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.rows[0].serviceName).toBe('مدير القنوات');

    switchFromHeader('en');
    tick(0);

    expect(api.getDiscountCodes).toHaveBeenCalledTimes(2);
    // Codes + catalog, first in Arabic, then both in English.
    expect(sentLangs).toEqual(['ar', 'ar', 'en', 'en']);
    expect(c.rows[0].serviceName).toBe('Channel manager');
    fixture.destroy();
  }));

  it('after the page is closed, a switch fetches nothing', fakeAsync(() => {
    const fixture = TestBed.createComponent(SubscriptionDiscountCodesComponent);
    fixture.detectChanges();
    fixture.destroy();

    switchFromHeader('en');
    tick(0);

    expect(api.getDiscountCodes).toHaveBeenCalledTimes(1);
  }));
});
