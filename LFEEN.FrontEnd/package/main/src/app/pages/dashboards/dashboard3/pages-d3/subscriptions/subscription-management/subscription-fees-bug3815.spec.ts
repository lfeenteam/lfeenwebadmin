import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { accountFeesSummary, lineChargeKind } from '../interfaces/account-fees.util';
import { MerchantSubscription, MerchantSubscriptionLine, SubscriberAccount } from '../interfaces/subscription.model';
import { SubscriptionManagementComponent } from './subscription-management.component';

/**
 * BUG-3815: the multi-line «Fees» cell showed monthlyEquivalentTotal alone. The API leaves message
 * packs out of it and counts per-operation lines only by last-30-days usage, so «Mock Success Name»
 * (SMS pack 60 + BNPL 50/operation) read «0 per month» and «لفين» read 80 with no hint of its 60 pack.
 */
describe('Subscription management fees cell (BUG-3815)', () => {
  const active = { status: 'Active', statusLabel: 'نشط' };
  const free = (name: string): MerchantSubscriptionLine =>
    ({ ...active, serviceKey: 'ministryOfTourism', serviceName: name, billingModel: 'Free', price: null, period: 'None' });
  const smsPack: MerchantSubscriptionLine =
    { ...active, serviceKey: 'smsGateway', serviceName: 'SMS', billingModel: 'Paid', period: 'MessagePack', periodLabel: 'باقة رسائل', price: 60, usageUnitType: 'None' };
  const bnpl: MerchantSubscriptionLine =
    { ...active, serviceKey: 'buyNowPayLater', serviceName: 'اشترِ الآن وادفع لاحقًا', billingModel: 'Paid', period: 'None', price: 0, usageUnitType: 'PerUnit', usageUnitPrice: 50 };
  const calls: MerchantSubscriptionLine =
    { ...active, serviceKey: 'ivrCalls', serviceName: 'المكالمات', billingModel: 'Paid', period: 'None', periodLabel: 'شهر', price: 80, usageUnitType: 'None' };
  const monthlyPackage: MerchantSubscriptionLine =
    { ...active, serviceKey: 'channelManager', serviceName: 'Channel', billingModel: 'Paid', period: 'None', periodLabel: 'شهر', price: 120 };

  const merchant = (services: MerchantSubscriptionLine[], monthlyEquivalentTotal: number | null): MerchantSubscription => ({
    accountId: 'e8fac444-0000-0000-0000-000000000000', merchantName: 'Mock Success Name', overallStatus: 'Active',
    activeServiceCount: services.filter(s => s.status === 'Active').length, monthlyEquivalentTotal, services,
  });

  describe('line charge kind', () => {
    it('tells free, monthly package, message pack and per-operation lines apart', () => {
      expect(lineChargeKind(free('منصة'))).toBe('free');
      expect(lineChargeKind({ ...calls, billingModel: 'BuiltIn' })).toBe('free');
      expect(lineChargeKind(calls)).toBe('package');
      expect(lineChargeKind(smsPack)).toBe('pack');
      expect(lineChargeKind(bnpl)).toBe('perUse');
    });

    it('treats a Paid line priced at 0 as free, like its own price cell does', () => {
      expect(lineChargeKind({ ...calls, price: 0 })).toBe('free');
      expect(lineChargeKind({ ...bnpl, usageUnitPrice: 0 })).toBe('free');
    });

    it('defaults a line without billingModel to Paid', () => {
      expect(lineChargeKind({ ...calls, billingModel: undefined })).toBe('package');
    });
  });

  describe('account summary', () => {
    it('«Mock Success Name»: 2 free + pack 60 + 50/operation, total 0 → usage-based, not «0 per month»', () => {
      expect(accountFeesSummary(['free', 'free', 'pack', 'perUse'], 0)).toBe('usage');
    });

    it('«لفين»: calls 80 + pack 60, total 80 → 80 per month + message packs', () => {
      expect(accountFeesSummary(['pack', 'package'], 80)).toBe('monthlyPlusPacks');
    });

    it('only free lines → free', () => {
      expect(accountFeesSummary(['free', 'free'], 0)).toBe('free');
    });

    it('unchanged: monthly packages only → the monthly figure', () => {
      expect(accountFeesSummary(['package', 'package'], 200)).toBe('monthly');
      expect(accountFeesSummary(['package', 'free'], 80)).toBe('monthly');
    });

    it('per-operation usage already in the figure → monthly figure, no packs note', () => {
      expect(accountFeesSummary(['package', 'perUse'], 130)).toBe('monthly');
    });

    it('unchanged: no active line at all → the plain figure', () => {
      expect(accountFeesSummary([], 0)).toBe('monthly');
    });
  });

  describe('component mapping', () => {
    let component: SubscriptionManagementComponent;
    const toAccount = (m: MerchantSubscription): SubscriberAccount => (component as any).toAccount(m);

    beforeEach(() => {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot()],
        providers: [
          { provide: SubscriptionsService, useValue: jasmine.createSpyObj('SubscriptionsService', ['getOverview', 'getMerchantSubscriptions']) },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error']) },
          { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate'], { url: '/ar/d3/subscriptions/management' }) },
        ],
      });
      component = TestBed.runInInjectionContext(() => new SubscriptionManagementComponent());
    });

    it('maps the bug report rows from GET /merchant-subscriptions', () => {
      const mock = toAccount(merchant([free('منصة 1'), free('منصة 2'), smsPack, bnpl], 0));
      expect(mock.feesSummary).toBe('usage');
      expect(mock.feesAmountValue).toBe(0);
      expect(mock.activeCount).toBe(4);

      const lfeen = toAccount({ ...merchant([smsPack, calls], 80), merchantName: 'لفين' });
      expect(lfeen.feesSummary).toBe('monthlyPlusPacks');
      expect(lfeen.feesAmountValue).toBe(80);
    });

    it('ignores lapsed lines: an expired pack next to an active package stays «monthly»', () => {
      const acc = toAccount(merchant([{ ...smsPack, status: 'Expired' }, calls, monthlyPackage], 200));
      expect(acc.activeServices.length).toBe(2);
      expect(acc.feesSummary).toBe('monthly');
    });

    it('keeps the single-line path untouched (its own price shows, not the summary)', () => {
      const acc = toAccount(merchant([smsPack], 0));
      expect(component.singleActiveService(acc)?.priceValue).toBe(60);
      expect(component.singleActiveService(acc)?.chargeKind).toBe('pack');
    });

    it('keeps the other line fields as before', () => {
      const [line] = toAccount(merchant([bnpl], 0)).services;
      expect(line.priceKind).toBe('perUnit');
      expect(line.priceValue).toBe(50);
      expect(line.billingModel).toBe('Paid');
      expect(line.expired).toBeFalse();
    });
  });
});
