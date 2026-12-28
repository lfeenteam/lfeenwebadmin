import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of } from 'rxjs';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { RidePayment, RidePaymentIssue, RidePaymentList } from '../../interfaces/ride-payments.model';
import { RidePaymentsApi } from '../../services/ride-payments.service';
import { RidePaymentsReconciliationComponent } from './reconciliation/ride-payments-reconciliation.component';
import { RidePaymentsComponent } from './ride-payments.component';

/**
 * BUG-5191: the payments footer and the reconciliation's "checked" / "need review" lines take the
 * plural form of their number (دفعة واحدة / دفعتان / 3 دفعات / 11 دفعة — 1 payment / 2 payments).
 */
const TAIL_AR = ' · الأحدث أولًا · التواريخ بتوقيت الرياض';
const TAIL_EN = ' · newest first · Riyadh time';

// As in src/assets/i18n/ar.json and en.json.
const AR = { d3: { ride: { payments: {
  footer: {
    zero: `لا توجد دفعات${TAIL_AR}`, one: `دفعة واحدة${TAIL_AR}`, two: `دفعتان${TAIL_AR}`,
    few: `{{count}} دفعات${TAIL_AR}`, many: `{{count}} دفعة${TAIL_AR}`, other: `{{count}} دفعة${TAIL_AR}`,
  },
  recon: {
    needsReview: {
      one: 'دفعة واحدة تحتاج إلى مراجعة', two: 'دفعتان تحتاجان إلى مراجعة', few: '{{count}} دفعات تحتاج إلى مراجعة',
      many: '{{count}} دفعة تحتاج إلى مراجعة', other: '{{count}} دفعة تحتاج إلى مراجعة',
    },
    checkedCount: {
      zero: 'لم تُفحص أي دفعة مدفوعة عند Lfeen', one: 'فُحصت دفعة مدفوعة واحدة عند Lfeen', two: 'فُحصت دفعتان مدفوعتان عند Lfeen',
      few: 'فُحصت {{count}} دفعات مدفوعة عند Lfeen', many: 'فُحصت {{count}} دفعة مدفوعة عند Lfeen', other: 'فُحصت {{count}} دفعة مدفوعة عند Lfeen',
    },
  },
} } } };
const EN = { d3: { ride: { payments: {
  footer: { zero: `No payments${TAIL_EN}`, one: `1 payment${TAIL_EN}`, other: `{{count}} payments${TAIL_EN}` },
  recon: {
    needsReview: { one: '1 payment needs review', other: '{{count}} payments need review' },
    checkedCount: { zero: 'No paid payments checked at Lfeen', one: '1 paid payment checked at Lfeen', other: '{{count}} paid payments checked at Lfeen' },
  },
} } } };

const payment = (id: string): RidePayment => ({
  paymentId: id, purposeKey: 'driver_debt', payerUserId: 'u1', payerName: 'محمد', driverId: 'd1', driverName: 'محمد',
  riderDebtId: null, statusKey: 'paid', statusText: null, amountHalalas: 1000, currency: 'SAR', intentId: `pi_${id}`,
  expiresAtUtc: null, paidAtUtc: null, excessHalalas: 0, failureCode: null, lastCheckedAtUtc: null,
  createdAtUtc: '2026-12-27T07:40:00Z', driverLedgerEntryId: null, riderDebtPaymentId: null, gateway: null,
});
const issue = (id: string): RidePaymentIssue => ({
  paymentId: id, kind: 'amount_mismatch', text: null, ourStatusKey: 'paid', ourAmountHalalas: 1000,
  gatewayStatus: 'succeeded', gatewayAmountHalalas: 900, excessHalalas: null,
});

function configure(lang: 'ar' | 'en', api: jasmine.SpyObj<RidePaymentsApi>, component: unknown) {
  TestBed.configureTestingModule({
    imports: [component as never, TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      { provide: RidePaymentsApi, useValue: api },
      { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
      { provide: Router, useValue: { navigate: jasmine.createSpy(), navigateByUrl: jasmine.createSpy(), url: `/${lang}/d3/ride/payments` } },
    ],
  });
  const translate = TestBed.inject(TranslateService);
  translate.setTranslation('ar', AR, true);
  translate.setTranslation('en', EN, true);
  translate.setDefaultLang('ar');
  translate.use(lang);
}

const n = (count: number, lang: string) => formatAppNumber(count, lang);

describe('Ride payments footer — plural (BUG-5191)', () => {
  function footer(lang: 'ar' | 'en', totalCount: number): string {
    const api = jasmine.createSpyObj<RidePaymentsApi>('RidePaymentsApi', ['list', 'get', 'reconciliation']);
    const items = Array.from({ length: Math.min(totalCount, 2) }, (_, i) => payment(`p${i}`));
    const list: RidePaymentList = {
      items, page: 1, pageSize: 20, totalCount, hasMore: totalCount > items.length,
      counts: { all: totalCount, pending: 0, paid: totalCount, failed: 0, canceled: 0, expired: 0 },
    };
    api.list.and.returnValue(of(list));
    configure(lang, api, RidePaymentsComponent);
    const fixture = TestBed.createComponent(RidePaymentsComponent);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('.rs-foot > span')?.textContent?.trim() ?? '';
  }

  it('Arabic: zero, one, two, few, many and other', () => {
    expect(footer('ar', 0)).toBe(`لا توجد دفعات${TAIL_AR}`);
    TestBed.resetTestingModule();
    expect(footer('ar', 1)).toBe(`دفعة واحدة${TAIL_AR}`);
    TestBed.resetTestingModule();
    expect(footer('ar', 2)).toBe(`دفعتان${TAIL_AR}`);
    TestBed.resetTestingModule();
    expect(footer('ar', 3)).toBe(`${n(3, 'ar')} دفعات${TAIL_AR}`);
    TestBed.resetTestingModule();
    expect(footer('ar', 11)).toBe(`${n(11, 'ar')} دفعة${TAIL_AR}`);
    TestBed.resetTestingModule();
    expect(footer('ar', 100)).toBe(`${n(100, 'ar')} دفعة${TAIL_AR}`);
  });

  it('English: 1 payment, 2 payments, and its own zero', () => {
    expect(footer('en', 1)).toBe(`1 payment${TAIL_EN}`);
    TestBed.resetTestingModule();
    expect(footer('en', 2)).toBe(`2 payments${TAIL_EN}`);
    TestBed.resetTestingModule();
    expect(footer('en', 0)).toBe(`No payments${TAIL_EN}`);
    TestBed.resetTestingModule();
    expect(footer('en', 1200)).toBe(`${n(1200, 'en')} payments${TAIL_EN}`);
  });
});

describe('Ride reconciliation — checked / need review plural (BUG-5191)', () => {
  function render(lang: 'ar' | 'en', checkedCount: number, issueCount: number) {
    const api = jasmine.createSpyObj<RidePaymentsApi>('RidePaymentsApi', ['list', 'get', 'reconciliation']);
    api.reconciliation.and.returnValue(of({
      healthy: issueCount === 0, checkedCount, truncated: false,
      issues: Array.from({ length: issueCount }, (_, i) => issue(`i${i}`)),
    }));
    configure(lang, api, RidePaymentsReconciliationComponent);
    const fixture = TestBed.createComponent(RidePaymentsReconciliationComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return {
      meta: el.querySelector('.rp-verdict-meta')?.textContent ?? '',
      title: el.querySelector('.rp-verdict-card h3')?.textContent?.trim() ?? '',
    };
  }

  it('Arabic: «فُحصت 0 دفعة» becomes «لم تُفحص أي دفعة», and 1 / 2 / 3 / 11 take their forms', () => {
    expect(render('ar', 0, 0).meta).toContain('لم تُفحص أي دفعة مدفوعة عند Lfeen');
    TestBed.resetTestingModule();
    expect(render('ar', 1, 0).meta).toContain('فُحصت دفعة مدفوعة واحدة عند Lfeen');
    TestBed.resetTestingModule();
    expect(render('ar', 2, 0).meta).toContain('فُحصت دفعتان مدفوعتان عند Lfeen');
    TestBed.resetTestingModule();
    expect(render('ar', 3, 0).meta).toContain(`فُحصت ${n(3, 'ar')} دفعات مدفوعة عند Lfeen`);
    TestBed.resetTestingModule();
    expect(render('ar', 11, 0).meta).toContain(`فُحصت ${n(11, 'ar')} دفعة مدفوعة عند Lfeen`);
  });

  it('Arabic: the "need review" title', () => {
    expect(render('ar', 5, 1).title).toBe('دفعة واحدة تحتاج إلى مراجعة');
    TestBed.resetTestingModule();
    expect(render('ar', 5, 2).title).toBe('دفعتان تحتاجان إلى مراجعة');
    TestBed.resetTestingModule();
    expect(render('ar', 5, 4).title).toBe(`${n(4, 'ar')} دفعات تحتاج إلى مراجعة`);
  });

  it('English: 1 paid payment / 2 paid payments, and 1 payment needs review / 3 payments need review', () => {
    const one = render('en', 1, 1);
    expect(one.title).toBe('1 payment needs review');
    expect(one.meta).toContain('1 paid payment checked at Lfeen');
    TestBed.resetTestingModule();
    const r = render('en', 2, 3);
    expect(r.meta).toContain('2 paid payments checked at Lfeen');
    expect(r.title).toBe('3 payments need review');
    TestBed.resetTestingModule();
    expect(render('en', 0, 0).meta).toContain('No paid payments checked at Lfeen');
  });
});
