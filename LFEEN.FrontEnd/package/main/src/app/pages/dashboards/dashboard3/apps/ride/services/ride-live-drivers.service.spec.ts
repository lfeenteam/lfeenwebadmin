import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from 'src/environments/environment';
import { RideLivePage, RideLiveQuery } from '../interfaces/ride-live-drivers.model';
import { parseRideLiveError } from '../utils/ride-live-drivers-errors';
import { liveDriverName, toLivePage } from '../utils/ride-live-drivers-normalize';
import { RideLiveDriversHttpService, RideLiveDriversLocalService } from './ride-live-drivers.service';

const WAIT = 300;
const Q: RideLiveQuery = { status: 'all', zone: null, search: '', pageNumber: 1, pageSize: 200 };

/** The guide's example answer. */
const GUIDE = {
  summary: {
    total: 3, online: 2, busy: 1, stale: 1, noLocation: 1, outsideZones: 0,
    zones: [
      { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah', online: 0, busy: 0 },
      { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', online: 1, busy: 1 },
    ],
  },
  items: [{
    driverId: '3f1c', userId: '8a2b', nameAr: 'أحمد محمد', nameEn: 'Ahmed Mohamed', availability: 'online',
    availabilityChangedAtUtc: '2026-12-16T09:00:00Z', latitude: 24.691, longitude: 46.685, headingDegrees: 90, speedKmh: 32.5,
    accuracyMeters: 8, locationRecordedAtUtc: '2026-12-16T09:30:10Z', heardAtUtc: '2026-12-16T09:30:11Z', heardSecondsAgo: 4,
    isStale: false, zoneCode: 'riyadh', zoneNameAr: 'الرياض', zoneNameEn: 'Riyadh', plateNumber: 'أ ب ج 1234',
    vehicleMake: 'Hyundai', vehicleModel: 'Elantra', vehicleColor: 'Silver', categoryKey: 'economy',
    categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy', currentTripId: null,
  }],
  pageNumber: 1, pageSize: 50, totalCount: 3, totalPages: 1, isCapped: false, locationsAvailable: true,
  staleAfterSeconds: 30, generatedAtUtc: '2026-12-16T09:30:15Z',
};

describe('toLivePage (TAS-3542)', () => {
  it('reads the guide example as is', () => {
    const p = toLivePage(GUIDE, Q);
    expect(p.summary.total).toBe(3);
    expect(p.summary.zones.map((z) => z.code)).toEqual(['jeddah', 'riyadh']);
    expect(p.items[0].driverId).toBe('3f1c');
    expect(p.items[0].availability).toBe('online');
    expect(p.items[0].latitude).toBe(24.691);
    expect(p.items[0].heardSecondsAgo).toBe(4);
    expect(p.locationsAvailable).toBeTrue();
    expect(p.staleAfterSeconds).toBe(30);
  });

  it('accepts an answer wrapped in { data }', () => {
    expect(toLivePage({ success: true, data: GUIDE }, Q).summary.total).toBe(3);
  });

  it('never breaks on a missing or broken answer', () => {
    const p = toLivePage(null, Q);
    expect(p.items).toEqual([]);
    expect(p.summary.total).toBe(0);
    expect(p.locationsAvailable).toBeTrue();
    expect(p.staleAfterSeconds).toBe(30);
  });

  it('drops a captain without an id, and an out-of-range location', () => {
    const p = toLivePage({ items: [{ nameAr: 'x' }, { driverId: 'd1', latitude: 200, longitude: 46 }] }, Q);
    expect(p.items.length).toBe(1);
    expect(p.items[0].latitude).toBeNull();
    expect(p.items[0].longitude).toBeNull();
  });

  it('marks a captain stale without the relay flag when unheard or heard too long ago', () => {
    const p = toLivePage({ staleAfterSeconds: 30, items: [{ driverId: 'a', heardSecondsAgo: 31 }, { driverId: 'b', heardSecondsAgo: 5 }, { driverId: 'c' }] }, Q);
    expect(p.items.map((d) => d.isStale)).toEqual([true, false, true]);
  });

  it('only an explicit false means the location store is down', () => {
    expect(toLivePage({ ...GUIDE, locationsAvailable: false }, Q).locationsAvailable).toBeFalse();
  });

  it('names the captain in the page language, the other one when missing', () => {
    expect(liveDriverName({ nameAr: 'أحمد', nameEn: 'Ahmed' }, 'en')).toBe('Ahmed');
    expect(liveDriverName({ nameAr: null, nameEn: 'Ahmed' }, 'ar')).toBe('Ahmed');
    expect(liveDriverName({ nameAr: null, nameEn: null }, 'ar')).toBeNull();
  });
});

describe('parseRideLiveError (TAS-3542)', () => {
  const err = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { success: false, errorCode } : null });

  it('maps the guide errors', () => {
    expect(parseRideLiveError(err(404, 'RIDE_ADMIN_NOT_CONFIGURED')).target).toBe('unavailable');
    expect(parseRideLiveError(err(400, 'VALIDATION_ERROR')).target).toBe('filter');
    expect(parseRideLiveError(err(403)).target).toBe('forbidden');
    expect(parseRideLiveError(err(500)).target).toBe('general');
    expect(parseRideLiveError(err(0)).messageKey).toBe('d3.ride.liveMap.errors.network');
  });
});

describe('RideLiveDriversHttpService (TAS-3542)', () => {
  let http: HttpTestingController;
  let api: RideLiveDriversHttpService;
  const base = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideLiveDriversHttpService, provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(RideLiveDriversHttpService);
  });

  afterEach(() => http.verify());

  it('asks the live list with the status filter and the page, without empty filters', () => {
    let page: RideLivePage | undefined;
    api.live({ ...Q, status: 'busy' }).subscribe((p) => (page = p));
    const req = http.expectOne((r) => r.url === `${base}/live`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('status')).toBe('busy');
    expect(req.request.params.get('pageNumber')).toBe('1');
    expect(req.request.params.get('pageSize')).toBe('200');
    expect(req.request.params.has('zone')).toBeFalse();
    expect(req.request.params.has('search')).toBeFalse();
    req.flush(GUIDE);
    expect(page!.items.length).toBe(1);
  });

  it('sends the zone and the trimmed search when set', () => {
    api.live({ ...Q, zone: 'riyadh', search: '  1234 ' }).subscribe();
    const req = http.expectOne((r) => r.url === `${base}/live`);
    expect(req.request.params.get('zone')).toBe('riyadh');
    expect(req.request.params.get('search')).toBe('1234');
    req.flush(GUIDE);
  });

  it('reads the service status from the captains status endpoint', () => {
    let enabled: boolean | undefined;
    api.status().subscribe((s) => (enabled = s.enabled));
    http.expectOne(`${base}/status`).flush({ enabled: false });
    expect(enabled).toBeFalse();
  });
});

describe('RideLiveDriversLocalService (TAS-3542)', () => {
  it('filters by status and zone, while the summary stays for everyone', fakeAsync(() => {
    const api = new RideLiveDriversLocalService();
    let page: RideLivePage | undefined;
    api.live({ ...Q, status: 'busy', zone: 'riyadh' }).subscribe((p) => (page = p));
    tick(WAIT);
    expect(page!.items.every((d) => d.availability === 'busy' && d.zoneCode === 'riyadh')).toBeTrue();
    expect(page!.summary.total).toBe(10);
  }));

  it('orders the newest location first and no location last', fakeAsync(() => {
    const api = new RideLiveDriversLocalService();
    let page: RideLivePage | undefined;
    api.live(Q).subscribe((p) => (page = p));
    tick(WAIT);
    const heard = page!.items.map((d) => d.heardSecondsAgo);
    expect(heard[heard.length - 1]).toBeNull();
    expect(heard[0]).toBe(1);
  }));

  it('answers VALIDATION_ERROR for an unknown zone', fakeAsync(() => {
    const api = new RideLiveDriversLocalService();
    let error: unknown;
    api.live({ ...Q, zone: 'mars' }).subscribe({ error: (e) => (error = e) });
    tick(WAIT);
    expect(parseRideLiveError(error).target).toBe('filter');
  }));
});
