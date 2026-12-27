import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RidePayment, RidePaymentList, RidePaymentReconciliation } from '../../interfaces/ride-payments.model';
import { RidePaymentsApi } from '../../services/ride-payments.service';
import { RidePaymentDetailComponent } from './detail/ride-payment-detail.component';
import { RidePaymentsReconciliationComponent, reconciliationGroupOf } from './reconciliation/ride-payments-reconciliation.component';
import { RidePaymentsComponent } from './ride-payments.component';

const payment = (o: Partial<RidePayment> = {}): RidePayment => ({
  paymentId: 'p1', purposeKey: 'driver_debt', payerUserId: 'u1', payerName: 'محمد العتيبي', driverId: 'd1', driverName: 'محمد العتيبي',
  riderDebtId: null, statusKey: 'paid', statusText: null, amountHalalas: 12000, currency: 'SAR', intentId: 'pi_8f21a6d0c90e1234',
  expiresAtUtc: null, paidAtUtc: '2026-12-27T07:43:00Z', excessHalalas: 0, failureCode: null, lastCheckedAtUtc: null,
  createdAtUtc: '2026-12-27T07:40:00Z', driverLedgerEntryId: 'l1', riderDebtPaymentId: null,
  gateway: { status: 'succeeded', amountHalalas: 12000, amountReceivedHalalas: 12000, paidAtUtc: '2026-12-27T07:43:00Z', failureCode: null },
  ...o,
});
const list = (items: RidePayment[] = [payment()]): RidePaymentList => ({
  items, page: 1, pageSize: 20, totalCount: items.length, hasMore: false,
  counts: { all: 3, pending: 1, paid: 1, failed: 0, canceled: 1, expired: 0 },
});

function makeApi() {
  return jasmine.createSpyObj<RidePaymentsApi>('RidePaymentsApi', ['list', 'get', 'reconciliation']);
}

function makeRouter(url: string) {
  return { navigate: jasmine.createSpy('navigate'), navigateByUrl: jasmine.createSpy('navigateByUrl'), url };
}

describe('RidePaymentsComponent (TAS-3725, A-025): the list', () => {
  let fixture: ComponentFixture<RidePaymentsComponent>;
  let api: jasmine.SpyObj<RidePaymentsApi>;
  let router: ReturnType<typeof makeRouter>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(query: Record<string, string> = {}, answer = of(list())) {
    api = makeApi();
    api.list.and.returnValue(answer);
    router = makeRouter('/ar/d3/ride/payments');
    params = new BehaviorSubject(convertToParamMap(query));
    TestBed.configureTestingModule({
      imports: [RidePaymentsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RidePaymentsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: params } },
        { provide: Router, useValue: router },
      ],
    });
    fixture = TestBed.createComponent(RidePaymentsComponent);
    fixture.detectChanges();
  }

  it('loads every payment by default and shows the counts on the tabs', () => {
    setup();
    expect(api.list).toHaveBeenCalledWith({ status: 'all', purpose: 'all', from: null, to: null, search: '', page: 1, pageSize: 20 });
    const counts = Array.from(el().querySelectorAll('.rs-tab .rs-count')).map((c) => c.textContent?.trim());
    expect(counts).toEqual(['3', '1', '1', '0', '1', '0']);
    expect(el().querySelectorAll('tbody tr').length).toBe(1);
  });

  it('reads the filters from the URL (status, purpose, custom period, search, page)', () => {
    setup({ status: 'paid', purpose: 'rider_debt', period: 'custom', from: '2026-12-20', to: '2026-12-27', q: 'pi_Ahh2', page: '2' });
    expect(api.list).toHaveBeenCalledWith({
      status: 'paid', purpose: 'rider_debt', from: '2026-12-20', to: '2026-12-27', search: 'pi_Ahh2', page: 2, pageSize: 20,
    });
  });

  it('ignores unknown values in the URL instead of sending them', () => {
    setup({ status: 'bogus', purpose: 'x', period: 'custom', from: '2026-12-27', to: '2026-12-01' });
    expect(api.list).toHaveBeenCalledWith({ status: 'all', purpose: 'all', from: null, to: null, search: '', page: 1, pageSize: 20 });
  });

  it('a tab click puts the status in the URL and goes back to page 1', () => {
    setup();
    (el().querySelectorAll('.rs-tab')[2] as HTMLButtonElement).click();
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'paid', page: null }, queryParamsHandling: 'merge' }));
  });

  it('waits for the typing to stop before searching', fakeAsync(() => {
    setup();
    fixture.componentInstance.onSearch('pi_');
    fixture.componentInstance.onSearch('pi_8f');
    tick(200);
    expect(router.navigate).not.toHaveBeenCalled();
    tick(200);
    expect(router.navigate).toHaveBeenCalledOnceWith([], jasmine.objectContaining({ queryParams: { q: 'pi_8f', page: null } }));
  }));

  it('opens a payment from its row', () => {
    setup();
    (el().querySelector('tbody tr') as HTMLElement).click();
    expect(router.navigate).toHaveBeenCalledWith(['p1'], jasmine.objectContaining({}));
  });

  it('names a rider debt by its number and its trip captain, not by the purpose again (the test answer of 27/12)', () => {
    setup({}, of(list([payment({
      paymentId: '4af877dd-20f9-4d51-9053-b6189d7305b4', purposeKey: 'rider_debt', statusKey: 'canceled', payerName: 'راكبة لفين التجريبية',
      driverName: 'كابتن لفين التجريبي', riderDebtId: '457fbda2-31e3-4bbb-8b1a-71e507e64fef', amountHalalas: 1259, gateway: null,
    })])));
    const c = fixture.componentInstance;
    const row = c.items()[0];
    expect(c.subject(row)).toBe('d3.ride.payments.debtRef');
    expect(c.subjectSub(row)).toBe('d3.ride.payments.tripCaptain');
    // The arrow is a plain table cell (a flex cell shifted the row's border).
    const last = el().querySelector('tbody tr td:last-child') as HTMLElement;
    expect(getComputedStyle(last).display).toBe('table-cell');
  });

  it('marks a payment with an excess', () => {
    setup({}, of(list([payment({ excessHalalas: 1500 })])));
    expect(el().querySelector('tbody tr')?.classList).toContain('is-acknowledged');
    expect(el().querySelector('.rp-excess')).not.toBeNull();
  });

  it('shows the "no match" state with a way back when filters find nothing', () => {
    setup({ status: 'failed' }, of(list([])));
    expect(el().querySelector('.rs-empty')?.textContent).toContain('d3.ride.payments.empty.filteredTitle');
    expect(el().querySelector('.rs-empty button')).not.toBeNull();
  });

  it('a filter the API refuses keeps the page and shows the message', () => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'ADMIN_FINANCE_FILTER_INVALID' } })));
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(el().querySelector('.rp-filter-alert')).not.toBeNull();
  });

  it('a 403 replaces the page with "no permission"', () => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 403 })));
    expect(fixture.componentInstance.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
  });
});

describe('RidePaymentDetailComponent (TAS-3725, A-026): one payment', () => {
  let fixture: ComponentFixture<RidePaymentDetailComponent>;
  let api: jasmine.SpyObj<RidePaymentsApi>;
  let router: ReturnType<typeof makeRouter>;
  let toastr: jasmine.SpyObj<ToastrService>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(p: RidePayment | null = payment(), perms = ['RideFinance.View']) {
    api = makeApi();
    api.get.and.returnValue(of(p));
    router = makeRouter('/ar/d3/ride/payments/p1');
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'error']);
    TestBed.configureTestingModule({
      imports: [RidePaymentDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RidePaymentsApi, useValue: api },
        { provide: LoginService, useValue: { permissions: signal(perms) } },
        { provide: ToastrService, useValue: toastr },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ paymentId: 'p1' })) } },
        { provide: Router, useValue: router },
      ],
    });
    fixture = TestBed.createComponent(RidePaymentDetailComponent);
    fixture.detectChanges();
  }

  it('reads the payment and shows it matching Lfeen Payments', () => {
    setup();
    expect(api.get).toHaveBeenCalledWith('p1');
    expect(fixture.componentInstance.matches()).toBeTrue();
    expect(el().querySelector('.rp-verdict.is-ok')).not.toBeNull();
    expect(el().querySelector('.rd-alert.is-warn')).toBeNull();
  });

  it('a canceled link that Lfeen also canceled (the test answer of 27/12): matching, nothing received, no red row', () => {
    setup(payment({
      purposeKey: 'rider_debt', statusKey: 'canceled', amountHalalas: 1259, paidAtUtc: null, driverLedgerEntryId: null,
      riderDebtId: '457fbda2-31e3-4bbb-8b1a-71e507e64fef', driverName: 'كابتن لفين التجريبي', lastCheckedAtUtc: null,
      expiresAtUtc: '2026-12-27T06:54:44.671Z',
      gateway: { status: 'canceled', amountHalalas: 1259, amountReceivedHalalas: 0, paidAtUtc: null, failureCode: null },
    }));
    const c = fixture.componentInstance;
    expect(c.matchKey()).toBe('yes');
    expect(c.receivedState()).toBe('none');
    expect(c.statusDiffers()).toBeFalse();
    expect(el().querySelectorAll('.rp-cmp tr.is-diff').length).toBe(0);
    // Empty facts are left out instead of showing «—».
    expect(el().textContent).not.toContain('d3.ride.payments.detail.lastChecked');
    expect(el().textContent).toContain('d3.ride.payments.detail.noEffectClosed');
    expect(el().textContent).toContain('d3.ride.payments.detail.tripCaptain');
  });

  it('flags a status Lfeen Payments disagrees with', () => {
    setup(payment({ statusKey: 'pending', paidAtUtc: null, driverLedgerEntryId: null }));
    expect(fixture.componentInstance.matches()).toBeFalse();
    expect(el().querySelector('.rp-verdict.is-bad')).not.toBeNull();
    expect(el().querySelector('.rp-cmp tr.is-diff')).not.toBeNull();
  });

  it('warns about an excess, and says no repayment was recorded', () => {
    setup(payment({ purposeKey: 'rider_debt', riderDebtId: 'r1', driverId: null, excessHalalas: 1500, driverLedgerEntryId: null }));
    expect(el().querySelector('.rd-alert.is-warn')?.textContent).toContain('d3.ride.payments.detail.excessTitle');
    expect(el().textContent).toContain('d3.ride.payments.detail.noRecord');
    expect(fixture.componentInstance.timeline().map((s) => s.titleKey)).toEqual(['created', 'paid', 'refund']);
  });

  it('says when Lfeen Payments could not be asked', () => {
    setup(payment({ gateway: null }));
    expect(fixture.componentInstance.matches()).toBeNull();
    expect(el().textContent).toContain('d3.ride.payments.detail.noGateway');
  });

  it('opens the captain ledger and the rider debt with the language kept', () => {
    setup();
    fixture.componentInstance.openLedger();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/ar/d3/ride/money/captains/d1');
    fixture.componentInstance.payment.set(payment({ purposeKey: 'rider_debt', riderDebtId: 'r1' }));
    fixture.componentInstance.openDebt();
    expect(router.navigate).toHaveBeenCalledWith(['/ar/d3/ride/money'], { queryParams: { tab: 'debts', status: 'all', debt: 'r1' } });
  });

  it('shows "Open in Lfeen Payments" only with LfeenPayments.View', () => {
    setup();
    expect(fixture.componentInstance.canOpenLfeen()).toBeFalse();
    TestBed.resetTestingModule();
    setup(payment(), ['RideFinance.View', 'LfeenPayments.View']);
    expect(fixture.componentInstance.canOpenLfeen()).toBeTrue();
    fixture.componentInstance.openLfeen();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/ar/d3/lfeen-payments/payments/pi_8f21a6d0c90e1234');
  });

  it('refresh reads again; a failed refresh keeps the page', () => {
    setup();
    api.get.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    fixture.componentInstance.refresh();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(toastr.error).toHaveBeenCalled();
  });

  it('shows "not found" for an unknown payment', () => {
    api = makeApi();
    setup(null);
    expect(fixture.componentInstance.status()).toBe('notFound');
    expect(el().textContent).toContain('d3.ride.payments.detail.notFound.title');
  });
});

describe('RidePaymentsReconciliationComponent (TAS-3725, A-035): the daily check', () => {
  let fixture: ComponentFixture<RidePaymentsReconciliationComponent>;
  let api: jasmine.SpyObj<RidePaymentsApi>;
  let router: ReturnType<typeof makeRouter>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(answer: RidePaymentReconciliation, query: Record<string, string> = {}) {
    api = makeApi();
    api.reconciliation.and.returnValue(of(answer));
    router = makeRouter('/en/d3/ride/reconciliation');
    TestBed.configureTestingModule({
      imports: [RidePaymentsReconciliationComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RidePaymentsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap(query)) } },
        { provide: Router, useValue: router },
      ],
    });
    fixture = TestBed.createComponent(RidePaymentsReconciliationComponent);
    fixture.detectChanges();
  }

  it('checks today by default and says "healthy" when nothing is listed', () => {
    setup({ healthy: true, checkedCount: 4, truncated: false, issues: [] });
    const [from, to] = api.reconciliation.calls.mostRecent().args;
    expect(from).toBe(to);
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(el().querySelector('.rp-verdict-card.is-bad')).toBeNull();
    expect(el().querySelectorAll('.rs-table').length).toBe(0);
  });

  it('groups the issues into the three checks, each row opening its payment', () => {
    setup({
      healthy: false, checkedCount: 2, truncated: true,
      issues: [
        { paymentId: 'a', kind: 'amount_mismatch', text: null, ourStatusKey: 'paid', ourAmountHalalas: 1000, gatewayStatus: 'succeeded', gatewayAmountHalalas: 900, excessHalalas: null },
        { paymentId: 'b', kind: 'status_mismatch', text: null, ourStatusKey: 'paid', ourAmountHalalas: 500, gatewayStatus: null, gatewayAmountHalalas: null, excessHalalas: null },
        { paymentId: 'c', kind: 'pending_too_long', text: null, ourStatusKey: 'pending', ourAmountHalalas: 300, gatewayStatus: null, gatewayAmountHalalas: null, excessHalalas: null },
        { paymentId: 'd', kind: 'excess_not_refunded', text: null, ourStatusKey: 'paid', ourAmountHalalas: 1500, gatewayStatus: null, gatewayAmountHalalas: null, excessHalalas: 1500 },
      ],
    }, { period: 'week' });
    const c = fixture.componentInstance;
    expect(c.period()).toBe('week');
    expect(c.byGroup().mismatch.map((i) => i.paymentId)).toEqual(['a', 'b']);
    expect(c.byGroup().pending.length).toBe(1);
    expect(c.byGroup().excess.length).toBe(1);
    expect(el().querySelector('.rp-verdict-card.is-bad')).not.toBeNull();
    expect(el().querySelectorAll('.rs-table').length).toBe(3);
    expect(el().querySelector('.rd-alert.is-warn')).not.toBeNull();
    (el().querySelector('tbody tr') as HTMLElement).click();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/en/d3/ride/payments/a');
  });

  it('an issue kind the page does not know yet joins the mismatches (never hidden)', () => {
    expect(reconciliationGroupOf('something_new')).toBeNull();
    setup({ healthy: false, checkedCount: 0, truncated: false, issues: [
      { paymentId: 'z', kind: 'something_new', text: 'نص من الخادم', ourStatusKey: 'paid', ourAmountHalalas: 1, gatewayStatus: null, gatewayAmountHalalas: null, excessHalalas: null },
    ] });
    expect(fixture.componentInstance.byGroup().mismatch.length).toBe(1);
    expect(el().textContent).toContain('نص من الخادم');
  });
});
