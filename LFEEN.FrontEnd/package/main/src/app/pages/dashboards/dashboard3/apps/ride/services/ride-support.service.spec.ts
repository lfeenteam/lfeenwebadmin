import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { environment } from 'src/environments/environment';
import { RideSupportCase, RideSupportDetail, RideSupportPage } from '../interfaces/ride-support.model';
import { parseRideSupportError, rideSupportErrorText } from '../utils/ride-support-errors';
import { toSupportDetail, toSupportPage } from '../utils/ride-support-normalize';
import { RideSupportHttpService, RideSupportLocalService, sortSupportCases } from './ride-support.service';

const WAIT = 300;

describe('RideSupportHttpService (TAS-3673)', () => {
  let http: HttpTestingController;
  let api: RideSupportHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/support-cases`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideSupportHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideSupportHttpService);
  });

  afterEach(() => http.verify());

  it('asks the list with status, kind and the page', () => {
    let page: RideSupportPage | undefined;
    api.list({ status: 'in_review', kind: 'complaint', pageNumber: 2, pageSize: 20 }).subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('status')).toBe('in_review');
    expect(req.request.params.get('kind')).toBe('complaint');
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    req.flush({
      items: [{ caseId: 'c1', tripId: 't1', kind: 'complaint', statusKey: 'in_review', reporterRole: 'rider', reporterName: 'لمى' }],
      counts: { open: 3, inReview: 1, openLostItems: 2, openComplaints: 2, oldestOpenAtUtc: '2026-12-20T08:00:00Z' },
      totalCount: 1, pageNumber: 2, pageSize: 20, totalPages: 1,
    });
    expect(page!.items[0].caseId).toBe('c1');
    // TAS-3818: no awaitingReply from the relay → null (the page hides the filter).
    expect(page!.counts).toEqual({ open: 3, inReview: 1, openLostItems: 2, openComplaints: 2, oldestOpenAtUtc: '2026-12-20T08:00:00Z', awaitingReply: null });
    expect(req.request.params.has('awaitingReply')).toBeFalse();
  });

  it('reads one case, URL-encoding its id', () => {
    api.get('a/b').subscribe();
    const req = http.expectOne(`${base}/a%2Fb`);
    expect(req.request.method).toBe('GET');
    req.flush({ case: { caseId: 'a/b', tripId: 't1', kind: 'lost_item', statusKey: 'open' }, canTake: true, canResolve: true });
  });

  it('takes with a POST and closes with { outcome, note }', () => {
    api.take('c1').subscribe();
    const take = http.expectOne(`${base}/c1/take`);
    expect(take.request.method).toBe('POST');
    take.flush({ success: true });

    api.resolve('c1', 'returned', 'سُلِّمت الحقيبة').subscribe();
    const res = http.expectOne(`${base}/c1/resolve`);
    expect(res.request.method).toBe('POST');
    expect(res.request.body).toEqual({ outcome: 'returned', note: 'سُلِّمت الحقيبة' });
    res.flush({ success: true });
  });
});

describe('RideSupportLocalService (TAS-3673)', () => {
  let api: RideSupportLocalService;
  beforeEach(() => (api = new RideSupportLocalService()));

  function list(status: 'active' | 'open' | 'in_review' | 'resolved' | 'all', kind: 'all' | 'lost_item' | 'complaint' = 'all'): RideSupportPage {
    let page: RideSupportPage | undefined;
    api.list({ status, kind, pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!;
  }

  function firstWith(status: string, kind?: string): RideSupportCase {
    return list('all').items.find((c) => c.statusKey === status && (!kind || c.kind === kind))!;
  }

  it('active = open + in review, open first and the oldest open on top; counts cover everything', fakeAsync(() => {
    const page = list('active');
    const statuses = page.items.map((c) => c.statusKey);
    expect(statuses).not.toContain('resolved');
    expect(statuses.indexOf('in_review')).toBeGreaterThan(statuses.lastIndexOf('open'));
    const open = page.items.filter((c) => c.statusKey === 'open');
    expect(Date.parse(open[0].openedAtUtc!)).toBeLessThan(Date.parse(open[1].openedAtUtc!));
    expect(page.counts.open).toBe(4);
    expect(page.counts.inReview).toBe(1);
    expect(page.counts.oldestOpenAtUtc).toBe(open[0].openedAtUtc);
  }));

  it('filters by kind', fakeAsync(() => {
    expect(list('all', 'complaint').items.every((c) => c.kind === 'complaint')).toBeTrue();
    expect(list('all', 'lost_item').items.every((c) => c.kind === 'lost_item')).toBeTrue();
  }));

  it('take moves an open case to in review', fakeAsync(() => {
    const c = firstWith('open');
    api.take(c.caseId).subscribe();
    tick(WAIT);
    let d: RideSupportDetail | undefined;
    api.get(c.caseId).subscribe((x) => (d = x));
    tick(WAIT);
    expect(d!.supportCase.statusKey).toBe('in_review');
    expect(d!.canTake).toBeFalse();
    expect(d!.canResolve).toBeTrue();
  }));

  it('resolve refuses an outcome of the other kind (400) and a second close with another outcome (409)', fakeAsync(() => {
    const complaint = firstWith('open', 'complaint');
    let err: any;
    api.resolve(complaint.caseId, 'returned', 'ملاحظة').subscribe({ error: (e) => (err = e) });
    tick(WAIT);
    expect(err.status).toBe(400);
    expect(err.error.errorCode).toBe('TRIP_SUPPORT_OUTCOME_INVALID');

    api.resolve(complaint.caseId, 'no_action', 'رُوجعت').subscribe();
    tick(WAIT);
    err = null;
    api.resolve(complaint.caseId, 'action_taken', 'مرة أخرى').subscribe({ error: (e) => (err = e) });
    tick(WAIT);
    expect(err.status).toBe(409);
    expect(err.error.errorCode).toBe('TRIP_SUPPORT_CASE_CLOSED');
  }));

  it('resolve needs a note', fakeAsync(() => {
    const c = firstWith('open', 'lost_item');
    let err: any;
    api.resolve(c.caseId, 'returned', '   ').subscribe({ error: (e) => (err = e) });
    tick(WAIT);
    expect(err.status).toBe(400);
  }));
});

describe('ride-support-normalize (TAS-3673)', () => {
  it('accepts an answer wrapped in { data } and reads missing counts as 0', () => {
    const page = toSupportPage({ success: true, data: { items: [{ id: 'c1', kind: 'LOST_ITEM', status: 'In_Review' }] } }, { pageNumber: 1, pageSize: 20 });
    expect(page.items[0].caseId).toBe('c1');
    expect(page.items[0].kind).toBe('lost_item');
    expect(page.items[0].statusKey).toBe('in_review');
    expect(page.counts.open).toBe(0);
    expect(page.totalPages).toBe(1);
  });

  it('reads people from a name or an object', () => {
    const page = toSupportPage({ items: [{ caseId: 'c1', reporter: { name: 'ريم' }, captainName: 'سالم', takenByName: 'منى' }] }, { pageNumber: 1, pageSize: 20 });
    expect(page.items[0].reporterName).toBe('ريم');
    expect(page.items[0].captainName).toBe('سالم');
    expect(page.items[0].takenBy).toBe('منى');
  });

  it('a case the reporter closed (resolvedBy = their role) reads as closed by the reporter', () => {
    const page = toSupportPage({ items: [
      { caseId: 'c1', statusKey: 'resolved', resolvedBy: 'rider' },
      { caseId: 'c2', statusKey: 'resolved', resolvedBy: 'Driver' },
      { caseId: 'c3', statusKey: 'resolved', resolvedByName: 'منى العمري' },
      { caseId: 'c4', statusKey: 'resolved', resolvedBy: 'something', closedByReporter: true },
    ] }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.map((c) => c.resolvedBy)).toEqual([null, null, 'منى العمري', null]);
  });

  it('reads a flat or nested detail; outcomes fall back to the kind\'s list', () => {
    const flat = toSupportDetail({ caseId: 'c1', kind: 'complaint', statusKey: 'open', canTake: true, canResolve: true, resolutionNote: null }, 'c1');
    expect(flat.supportCase.kind).toBe('complaint');
    expect(flat.canTake).toBeTrue();
    expect(flat.outcomes).toEqual(['action_taken', 'no_action', 'withdrawn', 'other']);

    const nested = toSupportDetail({ data: { case: { caseId: 'c2', kind: 'lost_item' }, canResolve: true, outcomes: ['returned', 'other'], trip: null } }, 'c2');
    expect(nested.supportCase.caseId).toBe('c2');
    expect(nested.outcomes).toEqual(['returned', 'other']);
    expect(nested.trip).toBeNull();
  });
});

describe('sortSupportCases (TAS-3673)', () => {
  it('open (oldest first), then in review, then closed (newest first)', () => {
    const c = (caseId: string, statusKey: any, openedAtUtc: string) => ({ caseId, statusKey, openedAtUtc }) as RideSupportCase;
    const out = sortSupportCases([
      c('r-old', 'resolved', '2026-12-01T00:00:00Z'), c('o-new', 'open', '2026-12-22T00:00:00Z'),
      c('rv', 'in_review', '2026-12-10T00:00:00Z'), c('o-old', 'open', '2026-12-20T00:00:00Z'), c('r-new', 'resolved', '2026-12-05T00:00:00Z'),
    ]);
    expect(out.map((x) => x.caseId)).toEqual(['o-old', 'o-new', 'rv', 'r-new', 'r-old']);
  });
});

describe('parseRideSupportError (TAS-3673)', () => {
  const translate = { instant: (k: string) => `T:${k}` } as unknown as TranslateService;
  const err = (status: number, errorCode?: string, message?: string) => new HttpErrorResponse({ status, error: { success: false, errorCode, message } });

  it('keeps the API message as it is on 400 / 409', () => {
    const e = parseRideSupportError(err(409, 'TRIP_SUPPORT_CASE_CLOSED', 'أُغلق البلاغ بنتيجة أخرى.'));
    expect(e.target).toBe('closed');
    expect(rideSupportErrorText(translate, e)).toBe('أُغلق البلاغ بنتيجة أخرى.');

    const o = parseRideSupportError(err(400, 'TRIP_SUPPORT_OUTCOME_INVALID', 'النتيجة لا تناسب النوع.'));
    expect(o.target).toBe('outcome');
    expect(rideSupportErrorText(translate, o)).toBe('النتيجة لا تناسب النوع.');
  });

  it('falls back to the translation when the message is missing or only the code', () => {
    const e = parseRideSupportError(err(409, 'TRIP_SUPPORT_CASE_CLOSED', 'TRIP_SUPPORT_CASE_CLOSED'));
    expect(rideSupportErrorText(translate, e)).toBe('T:d3.ride.support.errors.closed');
  });

  it('maps 403 / 404 / network / not configured to page states', () => {
    expect(parseRideSupportError(err(403)).target).toBe('forbidden');
    expect(parseRideSupportError(err(404)).target).toBe('notFound');
    expect(parseRideSupportError(err(0)).messageKey).toBe('d3.ride.support.errors.network');
    expect(parseRideSupportError(err(503, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    // A 403/500 message isn't shown as is.
    expect(parseRideSupportError(err(500, undefined, 'stack trace')).apiMessage).toBeNull();
  });
});
