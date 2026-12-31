import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RideTripRefundDetail, RideTripRefundPage } from '../interfaces/ride-trip-refunds.model';
import { RideTripRefundsHttpService, RideTripRefundsLocalService } from './ride-trip-refunds.service';

const WAIT = 300;

describe('RideTripRefundsHttpService (TAS-4090): the relay\'s routes', () => {
  let api: RideTripRefundsHttpService;
  let http: HttpTestingController;
  const base = `${environment.apiBaseUrl}/api/admin/ride/trip-refunds`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideTripRefundsHttpService, provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(RideTripRefundsHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists with status, page and (only when given) number', () => {
    api.list({ status: 'active', pageNumber: 1, pageSize: 20 }).subscribe();
    const a = http.expectOne((r) => r.url === base);
    expect(a.request.params.get('status')).toBe('active');
    expect(a.request.params.get('pageSize')).toBe('20');
    expect(a.request.params.has('number')).toBeFalse();
    a.flush({ items: [] });

    api.list({ status: 'all', number: ' RF-9FC7 ', pageNumber: 2, pageSize: 20 }).subscribe();
    const b = http.expectOne((r) => r.url === base);
    expect(b.request.params.get('number')).toBe('RF-9FC7');
    expect(b.request.params.get('pageNumber')).toBe('2');
    b.flush({ items: [] });
  });

  it('posts each decision to its own route with the guide\'s body, the id encoded', () => {
    api.act('a/b', 'take').subscribe();
    const take = http.expectOne(`${base}/a%2Fb/take`);
    expect(take.request.method).toBe('POST');
    take.flush({ refund: { refundId: 'a/b' } });

    api.approve('r1', { amountHalalas: 500, captainHalalas: null, note: 'x' }).subscribe();
    const approve = http.expectOne(`${base}/r1/approve`);
    expect(approve.request.body).toEqual({ amountHalalas: 500, captainHalalas: null, note: 'x' });
    approve.flush({ refund: { refundId: 'r1' } });

    api.act('r1', 'confirm').subscribe();
    http.expectOne(`${base}/r1/confirm`).flush({ refund: { refundId: 'r1' } });

    api.reject('r1', { rejectionKey: 'amount_correct', note: null }).subscribe();
    const reject = http.expectOne(`${base}/r1/reject`);
    expect(reject.request.body).toEqual({ rejectionKey: 'amount_correct', note: null });
    reject.flush({ refund: { refundId: 'r1' } });

    api.act('r1', 'send-as-points').subscribe();
    http.expectOne(`${base}/r1/send-as-points`).flush({ refund: { refundId: 'r1' } });
  });
});

describe('RideTripRefundsLocalService (TAS-4090): the same rules as Ride', () => {
  let api: RideTripRefundsLocalService;

  function detail(id: string): RideTripRefundDetail {
    let d: RideTripRefundDetail | undefined;
    api.get(id).subscribe((x) => (d = x));
    tick(WAIT);
    return d!;
  }

  function idOf(number: string): string {
    let page: RideTripRefundPage | undefined;
    api.list({ status: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((r) => r.number === number)!.refundId;
  }

  function error(call: (cb: { error: (e: HttpErrorResponse) => void }) => void): HttpErrorResponse {
    let e: HttpErrorResponse | undefined;
    call({ error: (x) => (e = x) });
    tick(WAIT);
    return e!;
  }

  beforeEach(() => (api = new RideTripRefundsLocalService()));

  it('up to 50 SAR: take, approve and it is sent at once (cash → points, 6 SAR = 120 points)', fakeAsync(() => {
    const id = idOf('RF-9FC794B6');
    api.adminName = 'سارة';
    api.act(id, 'take').subscribe();
    tick(WAIT);
    expect(detail(id).canDecide).toBeTrue();
    let d: RideTripRefundDetail | undefined;
    api.approve(id, {}).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.refund.statusKey).toBe('refunded');
    expect(d!.refund.methodKey).toBe('points');
    expect(d!.refund.points).toBe(120);
  }));

  it('above 50 SAR: waits for a second admin; the one who approved cannot confirm', fakeAsync(() => {
    const id = idOf('RF-2A71C0D3');
    api.adminName = 'سارة';
    api.act(id, 'take').subscribe();
    tick(WAIT);
    let d: RideTripRefundDetail | undefined;
    api.approve(id, { amountHalalas: 8000 }).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.refund.statusKey).toBe('awaiting_approval');
    expect(d!.canConfirm).toBeFalse();
    const e = error((cb) => api.act(id, 'confirm').subscribe(cb));
    expect(e.error.errorCode).toBe('TRIP_REFUND_NEEDS_ANOTHER_AGENT');

    api.adminName = 'أحمد';
    expect(detail(id).canConfirm).toBeTrue();
    api.act(id, 'confirm').subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.refund.statusKey).toBe('refunded');
    expect(d!.refund.confirmedBy).toBe('أحمد');
    expect(d!.refund.methodKey).toBe('card');
  }));

  it('refuses an amount above what can go back (with maxHalalas), and a captain share without a note', fakeAsync(() => {
    const id = idOf('RF-9FC794B6');
    api.act(id, 'take').subscribe();
    tick(WAIT);
    const tooHigh = error((cb) => api.approve(id, { amountHalalas: 700 }).subscribe(cb));
    expect(tooHigh.error.errorCode).toBe('TRIP_REFUND_AMOUNT_TOO_HIGH');
    expect(tooHigh.error.data.maxHalalas).toBe(600);
    const noNote = error((cb) => api.approve(id, { amountHalalas: 600, captainHalalas: 100 }).subscribe(cb));
    expect(noNote.error.errorCode).toBe('TRIP_REFUND_NOTE_REQUIRED');
  }));

  it('rejects with a known reason only; a decided request can\'t be taken again', fakeAsync(() => {
    const id = idOf('RF-9FC794B6');
    const bad = error((cb) => api.reject(id, { rejectionKey: 'nope' }).subscribe(cb));
    expect(bad.error.errorCode).toBe('TRIP_REFUND_REJECTION_INVALID');
    let d: RideTripRefundDetail | undefined;
    api.reject(id, { rejectionKey: 'amount_correct' }).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.refund.statusKey).toBe('rejected');
    const again = error((cb) => api.act(id, 'take').subscribe(cb));
    expect(again.error.errorCode).toBe('TRIP_REFUND_DECIDED');
  }));

  it('a refused card: send as points', fakeAsync(() => {
    const id = idOf('RF-E91F2B07');
    expect(detail(id).canSendAsPoints).toBeTrue();
    let d: RideTripRefundDetail | undefined;
    api.act(id, 'send-as-points').subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.refund.statusKey).toBe('refunded');
    expect(d!.refund.methodKey).toBe('points');
  }));

  it('the counts cover every waiting request whatever the filter; a search needs 4 characters', fakeAsync(() => {
    let page: RideTripRefundPage | undefined;
    api.list({ status: 'refunded', pageNumber: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.counts).toEqual(jasmine.objectContaining({ requested: 2, inReview: 1, awaitingApproval: 1, failed: 1 }));
    expect(page!.items.every((r) => r.statusKey === 'refunded')).toBeTrue();
    const short = error((cb) => api.list({ status: 'all', number: 'RF', pageNumber: 1, pageSize: 20 }).subscribe(cb));
    expect(short.error.errorCode).toBe('TRIP_REFUND_FILTER_INVALID');
  }));
});
