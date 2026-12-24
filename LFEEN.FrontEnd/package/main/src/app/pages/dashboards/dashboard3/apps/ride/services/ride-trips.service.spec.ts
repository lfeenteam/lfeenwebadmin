import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideTripDetail, RideTripsPage, RideTripsQuery } from '../interfaces/ride-trips.model';
import { RideTripsHttpService, RideTripsLocalService } from './ride-trips.service';
import { RidePricingHttpService, RidePricingLocalService } from './ride-pricing.service';
import { RidePricingRule } from '../interfaces/ride-pricing.model';

const q = (over: Partial<RideTripsQuery> = {}): RideTripsQuery => ({ status: 'all', from: '', to: '', search: '', pageNumber: 1, pageSize: 20, ...over });

describe('RideTripsHttpService (TAS-3596)', () => {
  let http: HttpTestingController;
  let api: RideTripsHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/trips`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideTripsHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideTripsHttpService);
  });

  afterEach(() => http.verify());

  it('sends the filters the guide lists, leaving empty ones out', () => {
    api.list(q({ status: 'live', from: '2026-12-16', to: '2026-12-22', search: '  ABC 123 ', pageNumber: 2, pageSize: 50 })).subscribe();
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.params.get('status')).toBe('live');
    expect(req.request.params.get('from')).toBe('2026-12-16');
    expect(req.request.params.get('to')).toBe('2026-12-22');
    expect(req.request.params.get('search')).toBe('ABC 123');
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('50');
    req.flush({ items: [], totalCount: 0 });

    api.list(q()).subscribe();
    const bare = http.expectOne((r) => r.url === base);
    expect(bare.request.params.has('from')).toBeFalse();
    expect(bare.request.params.has('search')).toBeFalse();
    bare.flush({ items: [] });
  });

  it('opens a trip and ends it with the reason in the body (ids encoded)', () => {
    let detail: RideTripDetail | undefined;
    api.emergencyEnd('a/b', 'بلاغ من الراكب').subscribe((d) => (detail = d));
    const req = http.expectOne(`${base}/a%2Fb/emergency-end`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'بلاغ من الراكب' });
    req.flush({ trip: { statusKey: 'emergency_ended' }, canEndForEmergency: false, events: [] });
    expect(detail?.trip.statusKey).toBe('emergency_ended');

    api.get('t-1').subscribe();
    http.expectOne(`${base}/t-1`).flush({ trip: {} });
  });
});

describe('RideTripsLocalService (TAS-3596)', () => {
  let api: RideTripsLocalService;
  const run = <T>(o: { subscribe: (h: { next: (v: T) => void; error: (e: unknown) => void }) => unknown }) => {
    let value: T | undefined;
    let error: unknown;
    o.subscribe({ next: (v) => (value = v), error: (e) => (error = e) });
    tick(400);
    return { value, error: error as HttpErrorResponse | undefined };
  };

  beforeEach(() => (api = new RideTripsLocalService()));

  it('filters by group and status, and counts live trips across the platform', fakeAsync(() => {
    const all = run<RideTripsPage>(api.list(q({ pageSize: 100 }))).value!;
    const live = run<RideTripsPage>(api.list(q({ status: 'live', pageSize: 100 }))).value!;
    const ended = run<RideTripsPage>(api.list(q({ status: 'ended', pageSize: 100 }))).value!;
    expect(live.totalCount + ended.totalCount).toBe(all.totalCount);
    expect(live.items.every((t) => t.isLive)).toBeTrue();
    expect(all.live?.total).toBe(live.totalCount);
    // `live` stays the same whatever the filter.
    expect(ended.live?.total).toBe(live.totalCount);
    const one = run<RideTripsPage>(api.list(q({ status: 'completed', pageSize: 100 }))).value!;
    expect(one.items.every((t) => t.statusKey === 'completed')).toBeTrue();
  }));

  it('searches by full trip number, name or plate', fakeAsync(() => {
    const id = api.ids()[0];
    expect(run<RideTripsPage>(api.list(q({ search: id }))).value!.items.map((t) => t.tripId)).toEqual([id]);
    expect(run<RideTripsPage>(api.list(q({ search: id.slice(0, 6) }))).value!.items.some((t) => t.tripId === id)).toBeFalse();
    expect(run<RideTripsPage>(api.list(q({ search: 'abc1234' }))).value!.items.every((t) => t.plateNumber === 'ABC 1234')).toBeTrue();
    expect(run<RideTripsPage>(api.list(q({ search: 'سارة' }))).value!.totalCount).toBeGreaterThan(0);
  }));

  it('refuses bad filters like the relay (ADMIN_TRIPS_FILTER_INVALID)', fakeAsync(() => {
    const code = (o: Partial<RideTripsQuery>) => (run(api.list(q(o))).error?.error as any)?.errorCode;
    expect(code({ status: 'nope' as any })).toBe('ADMIN_TRIPS_FILTER_INVALID');
    expect(code({ from: '2026-12-22', to: '2026-12-01' })).toBe('ADMIN_TRIPS_FILTER_INVALID');
    expect(code({ from: '2025-01-01', to: '2026-12-22' })).toBe('ADMIN_TRIPS_FILTER_INVALID');
    expect(code({ from: '22/12/2026', to: '2026-12-22' })).toBe('ADMIN_TRIPS_FILTER_INVALID');
    expect(code({ search: 'x'.repeat(101) })).toBe('ADMIN_TRIPS_FILTER_INVALID');
  }));

  it('ends a trip with a captain, once; refuses one still searching or already ended', fakeAsync(() => {
    const page = run<RideTripsPage>(api.list(q({ pageSize: 100 }))).value!;
    const arriving = page.items.find((t) => t.statusKey === 'arriving')!;
    const searching = page.items.find((t) => t.statusKey === 'searching')!;
    const completed = page.items.find((t) => t.statusKey === 'completed')!;

    expect((run(api.emergencyEnd(arriving.tripId, '  ')).error?.error as any).errorCode).toBe('TRIP_REASON_REQUIRED');
    expect((run(api.emergencyEnd(arriving.tripId, 'x'.repeat(501))).error?.error as any).errorCode).toBe('TRIP_REASON_TOO_LONG');

    const ended = run<RideTripDetail>(api.emergencyEnd(arriving.tripId, 'بلاغ من الراكب')).value!;
    expect(ended.trip.statusKey).toBe('emergency_ended');
    expect(ended.canEndForEmergency).toBeFalse();
    expect(ended.endReason).toBe('بلاغ من الراكب');
    expect(ended.events[ended.events.length - 1]).toEqual(jasmine.objectContaining({ to: 'emergency_ended', actor: 'admin' }));

    // Sent twice: the same trip back, nothing repeats.
    const again = run<RideTripDetail>(api.emergencyEnd(arriving.tripId, 'بلاغ من الراكب')).value!;
    expect(again.events.length).toBe(ended.events.length);

    expect(run(api.emergencyEnd(searching.tripId, 'سبب')).error?.status).toBe(409);
    expect(run(api.emergencyEnd(completed.tripId, 'سبب')).error?.status).toBe(409);
    expect((run(api.get('missing')).error?.error as any).errorCode).toBe('TRIP_NOT_FOUND');
  }));
});

describe('Ride pricing services (TAS-3596)', () => {
  it('relays the list with its filters and adds a version once', () => {
    TestBed.configureTestingModule({ providers: [RidePricingHttpService, provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const api = TestBed.inject(RidePricingHttpService);
    const base = `${environment.apiBaseUrl}/api/admin/ride/pricing-rules`;

    let rules: RidePricingRule[] = [];
    api.list('riyadh', 'economy').subscribe((r) => (rules = r));
    const req = http.expectOne((r) => r.url === base);
    expect(req.request.params.get('zone')).toBe('riyadh');
    expect(req.request.params.get('category')).toBe('economy');
    req.flush([{ zoneCode: 'riyadh', categoryKey: 'economy', baseFareHalalas: 500, isCurrent: true }]);
    expect(rules.length).toBe(1);

    const body = { zoneCode: 'riyadh', categoryKey: 'economy', baseFareHalalas: 500, perKmHalalas: 175, perMinuteHalalas: 30, minimumFareHalalas: 1500, effectiveFromUtc: null };
    api.create(body).subscribe();
    const post = http.expectOne(base);
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toEqual(body);
    post.flush({});
    http.verify();
  });

  it('options: an admin without RideZones.View still gets the page (empty lists)', () => {
    TestBed.configureTestingModule({ providers: [RidePricingHttpService, provideHttpClient(), provideHttpClientTesting()] });
    const http = TestBed.inject(HttpTestingController);
    const api = TestBed.inject(RidePricingHttpService);
    let result: unknown;
    api.options().subscribe((o) => (result = o));
    http.expectOne(`${environment.apiBaseUrl}/api/admin/ride/zones`).flush(null, { status: 403, statusText: 'Forbidden' });
    http.expectOne(`${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`).flush([{ key: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' }]);
    expect(result).toEqual({ zones: [], categories: [{ code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: null, isActive: null }] });
    http.verify();
  });

  it('local: validates amounts, start time, zone and category; marks the running version', fakeAsync(() => {
    const api = new RidePricingLocalService();
    const errorOf = (b: any) => {
      let code: string | undefined;
      api.create(b).subscribe({ error: (e) => (code = e.error.errorCode) });
      tick(400);
      return code;
    };
    const ok = { zoneCode: 'riyadh', categoryKey: 'economy', baseFareHalalas: 500, perKmHalalas: 200, perMinuteHalalas: 30, minimumFareHalalas: 1500, effectiveFromUtc: null };
    expect(errorOf({ ...ok, minimumFareHalalas: 0 })).toBe('PRICING_RULE_VALUE_INVALID');
    expect(errorOf({ ...ok, perKmHalalas: 1.5 })).toBe('PRICING_RULE_VALUE_INVALID');
    expect(errorOf({ ...ok, effectiveFromUtc: '2020-01-01T00:00:00Z' })).toBe('PRICING_RULE_EFFECTIVE_FROM_INVALID');
    expect(errorOf({ ...ok, zoneCode: 'cairo' })).toBe('ZONE_NOT_FOUND');
    expect(errorOf({ ...ok, categoryKey: 'boat' })).toBe('CATEGORY_NOT_FOUND');

    let saved: RidePricingRule | undefined;
    api.create(ok).subscribe((r) => (saved = r));
    tick(400);
    expect(saved?.isCurrent).toBeTrue();
    let list: RidePricingRule[] = [];
    api.list('riyadh', 'economy').subscribe((r) => (list = r));
    tick(400);
    expect(list.filter((r) => r.isCurrent).length).toBe(1);
    expect(list.find((r) => r.isCurrent)?.perKmHalalas).toBe(200);
  }));
});
