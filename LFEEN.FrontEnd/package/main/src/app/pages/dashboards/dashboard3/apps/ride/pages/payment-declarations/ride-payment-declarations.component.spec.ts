import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RideDeclarationPage, RideDeclarationQuery } from '../../interfaces/ride-payment-declarations.model';
import { RidePaymentDeclarationsApi, RidePaymentDeclarationsHttpService } from '../../services/ride-payment-declarations.service';
import { parseRideDeclarationError } from '../../utils/ride-payment-declarations-errors';
import { toDeclarationCounts, toDeclarationPage, toPaymentDeclaration } from '../../utils/ride-payment-declarations-normalize';
import { shiftDay } from '../../utils/ride-trips-normalize';
import {
  RidePaymentDeclarationsComponent, declarationDifference, declarationsRangeDays, readDeclarationsState,
} from './ride-payment-declarations.component';

const DRIVER = 'b2755b0b-2972-4b09-93cd-07547ddddfa9';
const TRIP = 'ca9b7316-2472-45b1-ab06-32ad8ffa34d4';

/** A row as the relay sends it today (TAS-3739), without TAS-4031's fields. */
function row(over: Record<string, unknown> = {}) {
  return {
    tripId: TRIP, driverId: DRIVER, driverName: 'فهد العتيبي', outcomeKey: 'dispute_opened',
    riderPaidHalalas: 4500, captainCollectedHalalas: 2000, transferReference: null, declaredAtUtc: '2026-12-27T18:42:10Z', ...over,
  };
}

describe('Payment declarations: reading the relay (TAS-3739)', () => {
  it('reads a row as the relay sends it; TAS-4031 fields stay null until they come', () => {
    const d = toPaymentDeclaration(row({ outcomeKey: 'RIDER_PAID_MORE', transferReference: 'TRX-1' }))!;
    expect(d).toEqual(jasmine.objectContaining({
      tripId: TRIP, driverName: 'فهد العتيبي', outcomeKey: 'rider_paid_more', riderPaidHalalas: 4500, captainCollectedHalalas: 2000,
      transferReference: 'TRX-1', debtId: null, paymentMethod: null,
    }));
    expect(toPaymentDeclaration({ driverId: DRIVER })).toBeNull();
  });

  it('reads TAS-4031 fields when they come', () => {
    const d = toPaymentDeclaration(row({ debtId: 'debt-1', paymentMethod: 'Transfer' }))!;
    expect(d.debtId).toBe('debt-1');
    expect(d.paymentMethod).toBe('transfer');
    expect(toPaymentDeclaration(row({ paymentMethod: 'card' }))!.paymentMethod).toBeNull();
  });

  it('reads the page (also wrapped in data), with counts only when the relay sends them', () => {
    const page = toDeclarationPage({ data: { items: [row(), {}], totalCount: 41, pageNumber: 2, pageSize: 20 } }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.totalCount).toBe(41);
    expect(page.totalPages).toBe(3);
    expect(page.counts).toBeNull();
    const withCounts = toDeclarationPage({ items: [], counts: { disputeOpened: 3, riderPaidMore: '2', riderPaidLess: 1 } }, { pageNumber: 1, pageSize: 20 });
    expect(withCounts.counts).toEqual({ disputeOpened: 3, riderPaidMore: 2, riderPaidLess: 1 });
    expect(toDeclarationCounts({})).toBeNull();
    expect(toDeclarationCounts(null)).toBeNull();
  });

  it('places each error: a bad filter under the filters, 403 forbidden, Ride off unavailable', () => {
    const bad = parseRideDeclarationError(new HttpErrorResponse({ status: 400, error: { errorCode: 'PAYMENT_DECLARATIONS_FILTER_INVALID', message: 'الفترة غير صحيحة.' } }));
    expect(bad.target).toBe('filter');
    expect(bad.apiMessage).toBe('الفترة غير صحيحة.');
    expect(parseRideDeclarationError(new HttpErrorResponse({ status: 400, error: { errorCode: 'VALIDATION_ERROR' } })).target).toBe('filter');
    expect(parseRideDeclarationError(new HttpErrorResponse({ status: 403 })).target).toBe('forbidden');
    expect(parseRideDeclarationError(new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })).target).toBe('unavailable');
    expect(parseRideDeclarationError(new HttpErrorResponse({ status: 0 })).messageKey).toContain('network');
  });

  it('reads the URL: the last 30 days by default, ?all=1 lifts the period, bad values are dropped', () => {
    const today = '2026-12-28';
    expect(readDeclarationsState({}, today)).toEqual(jasmine.objectContaining({ from: shiftDay(today, -29), to: today, driverId: null, outcome: null, page: 1 }));
    expect(readDeclarationsState({ all: '1' }, today)).toEqual(jasmine.objectContaining({ from: null, to: null }));
    const s = readDeclarationsState({ from: '2026-12-01', to: '2026-02-30', driverId: 'xyz', outcome: 'matches', page: '-2' }, today);
    expect(s).toEqual(jasmine.objectContaining({ from: '2026-12-01', to: null, driverId: null, outcome: null, page: 1 }));
    expect(readDeclarationsState({ driverId: DRIVER, outcome: 'rider_paid_less', page: '3', trip: TRIP }, today))
      .toEqual(jasmine.objectContaining({ driverId: DRIVER, outcome: 'rider_paid_less', page: 3, trip: TRIP }));
  });

  it('counts days and the difference', () => {
    expect(declarationsRangeDays('2026-12-01', '2026-12-30')).toBe(30);
    expect(declarationsRangeDays('2026-12-20', '2026-12-01')).toBeLessThan(1);
    expect(declarationsRangeDays(null, '2026-12-01')).toBeNull();
    expect(declarationDifference({ riderPaidHalalas: 4500, captainCollectedHalalas: 2000 })).toBe(2500);
    expect(declarationDifference({ riderPaidHalalas: 3000, captainCollectedHalalas: 3800 })).toBe(-800);
  });

  it('the HTTP service sends only the chosen filters to the relay', () => {
    TestBed.configureTestingModule({ providers: [RidePaymentDeclarationsHttpService, provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(RidePaymentDeclarationsHttpService);
    const http = TestBed.inject(HttpTestingController);
    let got: RideDeclarationPage | undefined;
    service.list({ from: '2026-12-01', to: null, driverId: DRIVER, outcome: null, pageNumber: 2, pageSize: 20 }).subscribe((p) => (got = p));
    const req = http.expectOne((r) => r.url.endsWith('/api/admin/ride/payment-declarations'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('from')).toBe('2026-12-01');
    expect(req.request.params.has('to')).toBeFalse();
    expect(req.request.params.has('outcome')).toBeFalse();
    expect(req.request.params.get('driverId')).toBe(DRIVER);
    expect(req.request.params.get('pageNumber')).toBe('2');
    req.flush({ items: [row()], totalCount: 1, pageNumber: 2, pageSize: 20, totalPages: 1 });
    expect(got!.items[0].driverName).toBe('فهد العتيبي');
    service.list({ from: null, to: null, driverId: null, outcome: 'rider_paid_more', pageNumber: 1, pageSize: 20 }).subscribe();
    const req2 = http.expectOne((r) => r.url.endsWith('/api/admin/ride/payment-declarations'));
    expect(req2.request.params.get('outcome')).toBe('rider_paid_more');
    req2.flush({ items: [] });
    http.verify();
  });
});

describe('RidePaymentDeclarationsComponent: the page (TAS-3739)', () => {
  let fixture: ComponentFixture<RidePaymentDeclarationsComponent>;
  let navigate: jasmine.Spy;
  let list: jasmine.Spy<(q: RideDeclarationQuery) => Observable<RideDeclarationPage>>;
  let params: BehaviorSubject<Record<string, string>>;
  const el = (): HTMLElement => fixture.nativeElement;
  const page = (items: unknown[], extra: Record<string, unknown> = {}): RideDeclarationPage =>
    toDeclarationPage({ items, totalCount: items.length, ...extra }, { pageNumber: 1, pageSize: 20 });
  const twoRows = () => page([row(), row({ tripId: 'trip-2', outcomeKey: 'rider_paid_less', riderPaidHalalas: 3000, captainCollectedHalalas: 3800, transferReference: 'TRX-88' })]);

  function setup(query: Record<string, string> = {}, answer: Observable<RideDeclarationPage> = of(twoRows()), perms = ['RideSupport.View', 'RideFinance.View']) {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    list = jasmine.createSpy('list').and.returnValue(answer);
    params = new BehaviorSubject(query);
    TestBed.configureTestingModule({
      imports: [RidePaymentDeclarationsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RidePaymentDeclarationsApi, useValue: { list } },
        { provide: ActivatedRoute, useValue: { queryParams: params } },
        { provide: Router, useValue: { navigate } },
        { provide: LoginService, useValue: { permissions: signal(perms) } },
      ],
    });
    fixture = TestBed.createComponent(RidePaymentDeclarationsComponent);
    fixture.detectChanges();
  }

  it('lists the declarations with both amounts, the difference and the outcome; no rider data', fakeAsync(() => {
    setup();
    const rows = el().querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('20.00');
    expect(rows[0].textContent).toContain('45.00');
    expect(rows[0].querySelector('.rpd-delta')!.classList).toContain('is-more');
    expect(rows[0].querySelector('.rpd-delta')!.textContent).toContain('+25.00');
    expect(rows[1].querySelector('.rpd-delta')!.classList).toContain('is-less');
    expect(rows[1].textContent).toContain('TRX-88');
    // The default period is the last 30 days, no captain, no outcome.
    const q = list.calls.mostRecent().args[0];
    expect(declarationsRangeDays(q.from, q.to)).toBe(30);
    expect(q).toEqual(jasmine.objectContaining({ driverId: null, outcome: null, pageNumber: 1, pageSize: 20 }));
    discardPeriodicTasks();
  }));

  it('without TAS-4031 counts: one total card, a color legend, no outcome cards and no method badge', fakeAsync(() => {
    setup();
    expect(el().querySelectorAll('.rpd-card').length).toBe(1);
    expect(el().querySelector('.rpd-legend')).not.toBeNull();
    expect(el().querySelector('.rpd-method')).toBeNull();
    discardPeriodicTasks();
  }));

  it('with TAS-4031 counts: the outcome cards show and filter through the URL', fakeAsync(() => {
    setup({}, of(page([row({ paymentMethod: 'cash' })], { counts: { disputeOpened: 4, riderPaidMore: 1, riderPaidLess: 5 } })));
    const cards = el().querySelectorAll<HTMLButtonElement>('.rpd-card');
    expect(cards.length).toBe(4);
    expect(cards[1].textContent).toContain('4');
    expect(el().querySelector('.rpd-method')).not.toBeNull();
    cards[3].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { outcome: 'rider_paid_less', page: null, trip: null }, queryParamsHandling: 'merge' }));
    discardPeriodicTasks();
  }));

  it('under an outcome filter the total card stays the sum of counts, not the filtered totalCount', fakeAsync(() => {
    // rider_paid_less on test: no rows, totalCount 0, but 4 disputes in the period.
    setup({ outcome: 'rider_paid_less' }, of(page([], { totalCount: 0, counts: { disputeOpened: 4, riderPaidMore: 0, riderPaidLess: 0 } })));
    const cards = el().querySelectorAll<HTMLButtonElement>('.rpd-card');
    expect(cards[0].querySelector('.rpd-card-value')!.textContent!.trim()).toBe('4');
    expect(cards[0].getAttribute('aria-pressed')).toBe('false');
    expect(cards[1].querySelector('.rpd-card-value')!.textContent!.trim()).toBe('4');
    expect(cards[3].querySelector('.rpd-card-value')!.textContent!.trim()).toBe('0');
    expect(cards[3].getAttribute('aria-pressed')).toBe('true');
    // The list itself still follows the filter.
    expect(el().querySelector('.rs-empty')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('an outcome in the URL is dropped when the relay has no counts (an older relay ignores it)', fakeAsync(() => {
    setup({ outcome: 'rider_paid_more' });
    expect(list.calls.mostRecent().args[0].outcome).toBe('rider_paid_more');
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { outcome: null, page: null, trip: null } }));
    discardPeriodicTasks();
  }));

  it('quick ranges and the captain chip go into the URL', fakeAsync(() => {
    setup({ driverId: DRIVER });
    expect(list.calls.mostRecent().args[0].driverId).toBe(DRIVER);
    expect(el().querySelector('.rpd-chip')!.textContent).toContain('d3.ride.declarations.filters.captain');
    const ranges = el().querySelectorAll<HTMLButtonElement>('.rpd-ranges button');
    ranges[ranges.length - 1].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { from: null, to: null, all: '1', page: null, trip: null } }));
    el().querySelector<HTMLButtonElement>('.rpd-chip-x')!.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { driverId: null, page: null, trip: null } }));
    discardPeriodicTasks();
  }));

  it('a start after the end is refused on the page, without a request', fakeAsync(() => {
    setup({ from: '2026-12-20', to: '2026-12-01' });
    expect(list).not.toHaveBeenCalled();
    expect(el().querySelector('.rpd-filter-error')).not.toBeNull();
    expect(el().querySelector('tbody')).toBeNull();
    discardPeriodicTasks();
  }));

  it('a 400 from the API shows its own words under the filters', fakeAsync(() => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'PAYMENT_DECLARATIONS_FILTER_INVALID', message: 'فترة غير صالحة.' } })));
    expect(el().querySelector('.rpd-filter-error')!.textContent).toContain('فترة غير صالحة.');
    discardPeriodicTasks();
  }));

  it('403 shows "no permission" without a retry; Ride off shows a retry', fakeAsync(() => {
    setup({}, throwError(() => new HttpErrorResponse({ status: 403 })));
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    expect(el().querySelector('.rd-blocker button')).toBeNull();
    TestBed.resetTestingModule();
    setup({}, throwError(() => new HttpErrorResponse({ status: 404, error: { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' } })));
    expect(el().querySelector('.rd-blocker button')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('an empty answer (e.g. an unknown captain) is not an error', fakeAsync(() => {
    setup({ driverId: DRIVER }, of(page([])));
    expect(el().querySelector('.rs-empty')).not.toBeNull();
    expect(el().querySelector('.rd-blocker')).toBeNull();
    discardPeriodicTasks();
  }));

  it('a row opens its details (?trip=); opening them does not read the list again', fakeAsync(() => {
    setup();
    el().querySelector<HTMLElement>('tbody tr')!.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { trip: TRIP }, queryParamsHandling: 'merge' }));
    const calls = list.calls.count();
    params.next({ trip: TRIP });
    fixture.detectChanges();
    expect(list.calls.count()).toBe(calls);
    const drawer = el().querySelector('.rpd-drawer')!;
    expect(drawer).not.toBeNull();
    expect(drawer.textContent).toContain('d3.ride.declarations.outcomes.dispute_opened.title');
    expect(drawer.querySelector('.rpd-timeline')!.querySelectorAll('li').length).toBe(2);
    discardPeriodicTasks();
  }));

  it('the details open the trip, the ledger and the disputed debts (the dispute itself once debtId comes)', fakeAsync(() => {
    setup({ trip: TRIP });
    const buttons = () => Array.from(el().querySelectorAll<HTMLButtonElement>('.rpd-actions button'));
    expect(buttons().length).toBe(3);
    buttons()[0].click();
    expect(navigate.calls.mostRecent().args).toEqual([['../money'], jasmine.objectContaining({ queryParams: { tab: 'debts', status: 'disputed' } })]);
    buttons()[1].click();
    expect(navigate.calls.mostRecent().args[0]).toEqual(['../trips', TRIP]);
    buttons()[2].click();
    expect(navigate.calls.mostRecent().args[0]).toEqual(['../money/captains', DRIVER]);
    TestBed.resetTestingModule();
    setup({ trip: TRIP }, of(page([row({ debtId: 'debt-9' })])));
    buttons()[0].click();
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { tab: 'debts', status: 'all', debt: 'debt-9' } }));
    discardPeriodicTasks();
  }));

  it('without RideFinance.View the money links are hidden (the trip still opens)', fakeAsync(() => {
    setup({ trip: TRIP }, of(twoRows()), ['RideSupport.View']);
    const buttons = Array.from(el().querySelectorAll<HTMLButtonElement>('.rpd-actions button'));
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent).toContain('d3.ride.declarations.details.openTrip');
    discardPeriodicTasks();
  }));

  it('"all of this captain" narrows the list to the captain', fakeAsync(() => {
    setup({ trip: TRIP });
    el().querySelector<HTMLButtonElement>('.rpd-only-captain')!.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { driverId: DRIVER, page: null, trip: null } }));
    discardPeriodicTasks();
  }));
});
