import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideRatingDisputeDetail, RideRatingDisputePage } from '../interfaces/ride-rating-disputes.model';
import { parseRideRatingDisputeError } from '../utils/ride-rating-disputes-errors';
import { toDisputeDetail, toDisputePage, toRatingDispute } from '../utils/ride-rating-disputes-normalize';
import { toTripDetail } from '../utils/ride-trips-normalize';
import { RideRatingDisputesHttpService, RideRatingDisputesLocalService, sortRatingDisputes } from './ride-rating-disputes.service';

const WAIT = 300;

describe('RideRatingDisputesHttpService (TAS-3679)', () => {
  let http: HttpTestingController;
  let api: RideRatingDisputesHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/rating-disputes`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideRatingDisputesHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideRatingDisputesHttpService);
  });

  afterEach(() => http.verify());

  it('asks the list with status and the page, and reads the real stars and the open count', () => {
    let page: RideRatingDisputePage | undefined;
    api.list({ status: 'decided', pageNumber: 2, pageSize: 20 }).subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('status')).toBe('decided');
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    req.flush({
      items: [
        { disputeId: 'd1', tripId: 't1', driverName: 'خالد', reasonKey: 'rider_behavior', statusKey: 'accepted', ratingStars: 1, ratingExclusionKey: 'dispute' },
        { disputeId: 'd2', tripId: 't2', driverName: 'فهد', reasonKey: 'other', statusKey: 'refused', ratingStars: null },
      ],
      counts: { open: 3, oldestOpenAtUtc: '2026-12-20T08:00:00Z' },
      totalCount: 2, pageNumber: 2, pageSize: 20, totalPages: 2,
    });
    expect(page!.items.map((d) => d.ratingStars)).toEqual([1, null]);
    expect(page!.items[0].ratingExclusionKey).toBe('dispute');
    expect(page!.counts).toEqual({ open: 3, oldestOpenAtUtc: '2026-12-20T08:00:00Z' });
    expect(page!.totalPages).toBe(2);
  });

  it('reads one dispute, URL-encoding its id', () => {
    api.get('a/b').subscribe();
    const req = http.expectOne(`${base}/a%2Fb`);
    expect(req.request.method).toBe('GET');
    req.flush({ disputeId: 'a/b', tripId: 't1', statusKey: 'open', canDecide: true, canAccept: false });
  });

  it('accepts and refuses with a POST and { note }', () => {
    api.decide('d1', 'accept', 'الراكب أساء التقييم').subscribe();
    const accept = http.expectOne(`${base}/d1/accept`);
    expect(accept.request.method).toBe('POST');
    expect(accept.request.body).toEqual({ note: 'الراكب أساء التقييم' });
    accept.flush({ success: true });

    api.decide('d1', 'refuse', 'التقييم خمس نجوم').subscribe();
    const refuse = http.expectOne(`${base}/d1/refuse`);
    expect(refuse.request.method).toBe('POST');
    expect(refuse.request.body).toEqual({ note: 'التقييم خمس نجوم' });
    refuse.flush({ success: true });
  });
});

describe('rating disputes normalize (TAS-3679)', () => {
  it('reads a dispute defensively: 0 or missing stars = not rated, keys lower-cased', () => {
    const d = toRatingDispute({ id: 'd1', tripId: 't1', driver: { name: 'خالد' }, reasonKey: 'RIDER_BEHAVIOR', status: 'Accepted', ratingStars: 0 });
    expect(d).toEqual(jasmine.objectContaining({
      disputeId: 'd1', driverName: 'خالد', reasonKey: 'rider_behavior', statusKey: 'accepted', ratingStars: null, ratingExclusionKey: null,
    }));
    expect(toRatingDispute({ tripId: 't1' })).toBeNull();
    expect(toRatingDispute({ disputeId: 'd2', statusKey: 'weird', ratingStars: '4' })!.statusKey).toBe('open');
    expect(toRatingDispute({ disputeId: 'd2', ratingStars: '4' })!.ratingStars).toBe(4);
  });

  it('accepts a page wrapped in { data }', () => {
    const page = toDisputePage({ data: { items: [{ disputeId: 'd1' }], counts: { open: 1 } } }, { pageNumber: 1, pageSize: 20 });
    expect(page.items.length).toBe(1);
    expect(page.counts.open).toBe(1);
    expect(page.totalPages).toBe(1);
  });

  it('reads the details: the trip with its full rating, and canAccept only while decidable', () => {
    const detail: RideRatingDisputeDetail = toDisputeDetail({
      disputeId: 'd1', tripId: 't1', statusKey: 'open', decisionNote: null, canDecide: true, canAccept: true,
      trip: {
        trip: { tripId: 't1', statusKey: 'completed' },
        rating: { stars: 2, tags: ['late'], comment: 'تأخر', exclusionKey: 'HARSH_RATER', excludedAtUtc: '2026-12-21T10:00:00Z' },
      },
    }, 'd1');
    expect(detail.canDecide).toBeTrue();
    expect(detail.canAccept).toBeTrue();
    expect(detail.trip!.rating).toEqual(jasmine.objectContaining({ stars: 2, exclusionKey: 'harsh_rater', excludedAtUtc: '2026-12-21T10:00:00Z' }));
    // Missing on the dispute itself: taken from the trip's rating.
    expect(detail.dispute.ratingStars).toBe(2);
    expect(detail.dispute.ratingExclusionKey).toBe('harsh_rater');

    const decided = toDisputeDetail({ disputeId: 'd2', statusKey: 'refused', canDecide: false, canAccept: true, decisionNote: 'لا شيء' }, 'd2');
    expect(decided.canAccept).toBeFalse();
    expect(decided.decisionNote).toBe('لا شيء');
    expect(decided.trip).toBeNull();
  });

  it('the trips page reads the rating\'s exclusion too (null when it counts)', () => {
    const counted = toTripDetail({ trip: { tripId: 't1' }, rating: { stars: 5, tags: [] } }, 't1');
    expect(counted.rating!.exclusionKey).toBeNull();
    expect(counted.rating!.excludedAtUtc).toBeNull();
    const excluded = toTripDetail({ trip: { tripId: 't1' }, rating: { stars: 1, exclusionKey: 'dispute', excludedAtUtc: '2026-12-21T10:00:00Z' } }, 't1');
    expect(excluded.rating!.exclusionKey).toBe('dispute');
  });
});

describe('rating disputes errors (TAS-3679)', () => {
  const err = (status: number, errorCode?: string, message?: string) =>
    new HttpErrorResponse({ status, error: errorCode ? { success: false, errorCode, message } : null });

  it('places each relay refusal, with the API\'s own words on 400 / 409', () => {
    expect(parseRideRatingDisputeError(err(400, 'TRIP_RATING_DISPUTE_DECISION_NOTE_REQUIRED', 'اكتب ملاحظة')).target).toBe('note');
    const nothing = parseRideRatingDisputeError(err(409, 'TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE', 'لا تقييم'));
    expect(nothing.target).toBe('nothingToExclude');
    expect(nothing.apiMessage).toBe('لا تقييم');
    expect(parseRideRatingDisputeError(err(409, 'TRIP_RATING_DISPUTE_DECIDED')).target).toBe('decided');
    expect(parseRideRatingDisputeError(err(400, 'TRIP_RATING_DISPUTE_FILTER_INVALID')).target).toBe('filter');
    expect(parseRideRatingDisputeError(err(403)).target).toBe('forbidden');
    expect(parseRideRatingDisputeError(err(404)).target).toBe('notFound');
    expect(parseRideRatingDisputeError(err(503, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRideRatingDisputeError(err(0)).messageKey).toBe('d3.ride.support.disputes.errors.network');
  });
});

describe('RideRatingDisputesLocalService (TAS-3679)', () => {
  let api: RideRatingDisputesLocalService;

  beforeEach(() => (api = new RideRatingDisputesLocalService()));

  function page(status: 'open' | 'accepted' | 'refused' | 'decided' | 'all'): RideRatingDisputePage {
    let p: RideRatingDisputePage | undefined;
    api.list({ status, pageNumber: 1, pageSize: 20 }).subscribe((x) => (p = x));
    tick(WAIT);
    return p!;
  }

  it('orders open first (oldest on top) and counts open whatever the filter', fakeAsync(() => {
    const all = page('all');
    const open = all.items.filter((d) => d.statusKey === 'open');
    expect(all.items.slice(0, open.length).every((d) => d.statusKey === 'open')).toBeTrue();
    const times = open.map((d) => Date.parse(d.openedAtUtc!));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(page('decided').items.every((d) => d.statusKey !== 'open')).toBeTrue();
    expect(page('accepted').counts.open).toBe(all.counts.open);
  }));

  it('accepting a trip with no rating is refused (nothing to exclude); refusing it works', fakeAsync(() => {
    const unrated = page('open').items.find((d) => d.ratingStars === null)!;
    let detail: RideRatingDisputeDetail | undefined;
    api.get(unrated.disputeId).subscribe((d) => (detail = d));
    tick(WAIT);
    expect(detail!.canDecide).toBeTrue();
    expect(detail!.canAccept).toBeFalse();

    let error: any;
    api.decide(unrated.disputeId, 'accept', 'ملاحظة').subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(error.error.errorCode).toBe('TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE');

    let done = false;
    api.decide(unrated.disputeId, 'refuse', 'لا تقييم').subscribe(() => (done = true));
    tick(WAIT);
    expect(done).toBeTrue();
  }));

  it('accepting leaves the rating out (exclusion = dispute); a second decision is refused', fakeAsync(() => {
    const rated = page('open').items.find((d) => d.ratingStars !== null && !d.ratingExclusionKey)!;
    let error: any;
    api.decide(rated.disputeId, 'accept', '  ').subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(error.error.errorCode).toBe('TRIP_RATING_DISPUTE_DECISION_NOTE_REQUIRED');

    api.decide(rated.disputeId, 'accept', 'ثبت سوء التقييم').subscribe();
    tick(WAIT);
    let detail: RideRatingDisputeDetail | undefined;
    api.get(rated.disputeId).subscribe((d) => (detail = d));
    tick(WAIT);
    expect(detail!.dispute.statusKey).toBe('accepted');
    expect(detail!.canDecide).toBeFalse();
    expect(detail!.trip!.rating!.exclusionKey).toBe('dispute');
    expect(detail!.decisionNote).toBe('ثبت سوء التقييم');

    api.decide(rated.disputeId, 'refuse', 'مرة أخرى').subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(error.error.errorCode).toBe('TRIP_RATING_DISPUTE_DECIDED');
  }));

  it('sortRatingDisputes puts decided ones newest first after the open ones', () => {
    const d = (id: string, statusKey: any, openedAtUtc: string, decidedAtUtc: string | null = null) =>
      toRatingDispute({ disputeId: id, statusKey, openedAtUtc, decidedAtUtc })!;
    const sorted = sortRatingDisputes([
      d('old-decided', 'refused', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'),
      d('new-open', 'open', '2026-12-20T00:00:00Z'),
      d('new-decided', 'accepted', '2026-12-10T00:00:00Z', '2026-12-11T00:00:00Z'),
      d('old-open', 'open', '2026-12-19T00:00:00Z'),
    ]);
    expect(sorted.map((x) => x.disputeId)).toEqual(['old-open', 'new-open', 'new-decided', 'old-decided']);
  });
});

describe('rating disputes: refusing waits for the rider\'s rating window (TAS-3904 / BUG-4889)', () => {
  const FROM = '2026-12-30T09:00:00Z';

  it('reads refusableFromUtc and awaitingRating from the list\'s item', () => {
    const d = toRatingDispute({ disputeId: 'd1', statusKey: 'open', refusableFromUtc: FROM, awaitingRating: true })!;
    expect(d.refusableFromUtc).toBe(FROM);
    expect(d.awaitingRating).toBeTrue();
    // An older relay: no fields, nothing awaiting.
    const old = toRatingDispute({ disputeId: 'd2', statusKey: 'open' })!;
    expect(old.refusableFromUtc).toBeNull();
    expect(old.awaitingRating).toBeFalse();
  });

  it('reads canRefuse from the details, with the dispute under `dispute`', () => {
    const detail = toDisputeDetail({
      dispute: { disputeId: 'd1', statusKey: 'open', ratingStars: 4, refusableFromUtc: FROM, awaitingRating: false },
      canDecide: true, canAccept: true, canRefuse: false,
    }, 'd1');
    expect(detail.canDecide).toBeTrue();
    expect(detail.canAccept).toBeTrue();
    expect(detail.canRefuse).toBeFalse();
    expect(detail.dispute.refusableFromUtc).toBe(FROM);
  });

  it('the four cases of the guide', () => {
    const read = (canAccept: boolean, canRefuse: boolean) =>
      toDisputeDetail({ disputeId: 'd', statusKey: 'open', canDecide: canAccept || canRefuse, canAccept, canRefuse }, 'd');
    // no rating, before 7 days · rated, before · rated, after · no rating, after
    expect([read(false, false), read(true, false), read(true, true), read(false, true)]
      .map((x) => [x.canDecide, x.canAccept, x.canRefuse]))
      .toEqual([[false, false, false], [true, true, false], [true, true, true], [true, false, true]]);
  });

  it('before Ride\'s deploy (no canRefuse): refusing follows canDecide, as before', () => {
    expect(toDisputeDetail({ disputeId: 'd', statusKey: 'open', canDecide: true, canAccept: false }, 'd').canRefuse).toBeTrue();
    expect(toDisputeDetail({ disputeId: 'd', statusKey: 'refused', canDecide: false }, 'd').canRefuse).toBeFalse();
  });

  it('TOO_EARLY_TO_REFUSE has its own place (not "already decided"), with the API\'s words', () => {
    const e = parseRideRatingDisputeError(new HttpErrorResponse({
      status: 409, error: { success: false, errorCode: 'TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE', message: 'الرفض متاح بعد انتهاء المهلة' },
    }));
    expect(e.target).toBe('tooEarly');
    expect(e.apiMessage).toBe('الرفض متاح بعد انتهاء المهلة');
    expect(e.messageKey).toBe('d3.ride.support.disputes.errors.tooEarlyToRefuse');
    // The same code under `code`, as some answers send it.
    const viaCode = parseRideRatingDisputeError(new HttpErrorResponse({
      status: 409, error: { success: false, code: 'TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE', message: 'لا تقييم' },
    }));
    expect(viaCode.target).toBe('nothingToExclude');
    expect(viaCode.errorCode).toBe('TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE');
  });

  describe('the local source follows the same rules', () => {
    let api: RideRatingDisputesLocalService;
    beforeEach(() => (api = new RideRatingDisputesLocalService()));

    function openItems() {
      let p: RideRatingDisputePage | undefined;
      api.list({ status: 'open', pageNumber: 1, pageSize: 20 }).subscribe((x) => (p = x));
      tick(WAIT);
      return p!.items;
    }
    function detailOf(id: string): RideRatingDisputeDetail {
      let d: RideRatingDisputeDetail | undefined;
      api.get(id).subscribe((x) => (d = x));
      tick(WAIT);
      return d!;
    }
    const refusableNow = (d: { refusableFromUtc: string | null }) => Date.now() >= Date.parse(d.refusableFromUtc!);

    it('covers the four cases, and only "not rated, before 7 days" is awaiting', fakeAsync(() => {
      const items = openItems();
      const cases = items.map((d) => {
        const x = detailOf(d.disputeId);
        return { rated: d.ratingStars !== null, after: refusableNow(d), awaiting: d.awaitingRating, accept: x.canAccept, refuse: x.canRefuse, decide: x.canDecide };
      });
      const find = (rated: boolean, after: boolean) => cases.find((c) => c.rated === rated && c.after === after)!;
      expect(find(false, false)).toEqual(jasmine.objectContaining({ awaiting: true, accept: false, refuse: false, decide: false }));
      expect(find(true, false)).toEqual(jasmine.objectContaining({ awaiting: false, accept: true, refuse: false, decide: true }));
      expect(find(true, true)).toEqual(jasmine.objectContaining({ awaiting: false, accept: true, refuse: true, decide: true }));
      expect(find(false, true)).toEqual(jasmine.objectContaining({ awaiting: false, accept: false, refuse: true, decide: true }));
    }));

    it('refusing before refusableFromUtc → 409 TOO_EARLY_TO_REFUSE; once the window ends it works', fakeAsync(() => {
      const early = openItems().find((d) => d.ratingStars !== null && !refusableNow(d))!;
      let error: any;
      api.decide(early.disputeId, 'refuse', 'لا يوجد ما يثبت').subscribe({ error: (e) => (error = e) });
      tick(WAIT);
      expect(error.status).toBe(409);
      expect(error.error.errorCode).toBe('TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE');
      expect(detailOf(early.disputeId).dispute.statusKey).toBe('open');

      api.endRatingWindow(early.disputeId);
      expect(detailOf(early.disputeId).canRefuse).toBeTrue();
      let done = false;
      api.decide(early.disputeId, 'refuse', 'لا يوجد ما يثبت').subscribe(() => (done = true));
      tick(WAIT);
      expect(done).toBeTrue();
    }));

    it('the rider rates while waiting: no longer awaiting, accepting opens, refusing stays off', fakeAsync(() => {
      const waiting = openItems().find((d) => d.awaitingRating)!;
      api.rateNow(waiting.disputeId, 1);
      const d = detailOf(waiting.disputeId);
      expect(d.dispute.awaitingRating).toBeFalse();
      expect([d.canDecide, d.canAccept, d.canRefuse]).toEqual([true, true, false]);
    }));
  });
});
