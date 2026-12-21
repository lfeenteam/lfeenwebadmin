import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RideVehicleCategory, RideZone } from '../interfaces/ride-zones.model';
import { RideZonesHttpService, RideZonesLocalService } from './ride-zones.service';

describe('Ride zones data (TAS-3541)', () => {
  describe('HTTP relay', () => {
    let service: RideZonesHttpService;
    let http: HttpTestingController;
    const base = `${environment.apiBaseUrl}/api/admin/ride`;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [RideZonesHttpService, provideHttpClient(), provideHttpClientTesting()],
      });
      service = TestBed.inject(RideZonesHttpService);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('reads the status, zones and categories from the guide\'s URLs', () => {
      let enabled: boolean | undefined;
      let zones: unknown[] | undefined;
      let categories: unknown[] | undefined;
      service.status().subscribe((s) => (enabled = s.enabled));
      service.listZones().subscribe((z) => (zones = z));
      service.listCategories().subscribe((c) => (categories = c));
      http.expectOne({ method: 'GET', url: `${base}/zones/status` }).flush({ enabled: true });
      http.expectOne({ method: 'GET', url: `${base}/zones` }).flush([]);
      http.expectOne({ method: 'GET', url: `${base}/vehicle-categories` }).flush([]);
      expect(enabled).toBeTrue();
      expect(zones).toEqual([]);
      expect(categories).toEqual([]);
    });

    it('puts the code / key in its own encoded URL segment on update', () => {
      service.updateZone('riyadh north', { isActive: false }).subscribe();
      service.updateCategory('family/xl', { seats: 6 }).subscribe();
      const zone = http.expectOne(`${base}/zones/riyadh%20north`);
      expect(zone.request.method).toBe('PUT');
      expect(zone.request.body).toEqual({ isActive: false });
      zone.flush({});
      const cat = http.expectOne(`${base}/vehicle-categories/family%2Fxl`);
      expect(cat.request.body).toEqual({ seats: 6 });
      cat.flush({});
    });

    it('sends a create once and does not retry it on failure', () => {
      let failed = false;
      service.createZone({ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh', centerLatitude: 24.7, centerLongitude: 46.6, radiusMeters: 40000 })
        .subscribe({ error: () => (failed = true) });
      http.expectOne({ method: 'POST', url: `${base}/zones` }).flush(
        { success: false, errorCode: 'ZONE_CODE_TAKEN' }, { status: 409, statusText: 'Conflict' }
      );
      http.expectNone(`${base}/zones`);
      expect(failed).toBeTrue();
    });
  });

  describe('local data', () => {
    let service: RideZonesLocalService;
    const zone = { code: 'abha', nameAr: 'أبها', nameEn: 'Abha', centerLatitude: 18.2, centerLongitude: 42.5, radiusMeters: 15000 };

    beforeEach(() => {
      service = new RideZonesLocalService();
    });

    function run<T>(source: import('rxjs').Observable<T>): { value?: T; error?: HttpErrorResponse } {
      const out: { value?: T; error?: HttpErrorResponse } = {};
      source.subscribe({ next: (v) => (out.value = v), error: (e) => (out.error = e) });
      tick(400);
      return out;
    }

    it('lists zones by code and categories by order, then key', fakeAsync(() => {
      const zones = run(service.listZones()).value as RideZone[];
      expect(zones.map((z) => z.code)).toEqual([...zones.map((z) => z.code)].sort());
      const cats = run(service.listCategories()).value as RideVehicleCategory[];
      expect(cats.map((c) => c.sortOrder)).toEqual([...cats.map((c) => c.sortOrder)].sort((a, b) => a - b));
    }));

    it('adds a zone, active unless told otherwise', fakeAsync(() => {
      const created = run(service.createZone(zone)).value as RideZone;
      expect(created.isActive).toBeTrue();
      expect((run(service.listZones()).value as RideZone[]).some((z) => z.code === 'abha')).toBeTrue();
    }));

    it('refuses a taken code (409) and a bad code (400) with Ride\'s error codes', fakeAsync(() => {
      const taken = run(service.createZone({ ...zone, code: 'riyadh' })).error!;
      expect(taken.status).toBe(409);
      expect(taken.error.errorCode).toBe('ZONE_CODE_TAKEN');
      const bad = run(service.createZone({ ...zone, code: 'Abha' })).error!;
      expect(bad.status).toBe(400);
      expect(bad.error.errorCode).toBe('ZONE_CODE_INVALID');
    }));

    it('checks names, point and radius', fakeAsync(() => {
      expect(run(service.createZone({ ...zone, nameAr: 'أ<ب' })).error!.error.errorCode).toBe('ZONE_NAME_REQUIRED');
      expect(run(service.createZone({ ...zone, centerLatitude: 91 })).error!.error.errorCode).toBe('ZONE_POINT_INVALID');
      expect(run(service.createZone({ ...zone, radiusMeters: 499 })).error!.error.errorCode).toBe('ZONE_RADIUS_INVALID');
      expect(run(service.createZone({ ...zone, radiusMeters: 200001 })).error!.error.errorCode).toBe('ZONE_RADIUS_INVALID');
    }));

    it('updates only the fields sent and keeps the code from the URL', fakeAsync(() => {
      const before = (run(service.listZones()).value as RideZone[]).find((z) => z.code === 'riyadh')!;
      const after = run(service.updateZone('riyadh', { radiusMeters: 45000, code: 'other' } as any)).value as RideZone;
      expect(after.code).toBe('riyadh');
      expect(after.radiusMeters).toBe(45000);
      expect(after.nameAr).toBe(before.nameAr);
    }));

    it('stops and starts with isActive only, and 404s an unknown code', fakeAsync(() => {
      expect((run(service.updateZone('riyadh', { isActive: false })).value as RideZone).isActive).toBeFalse();
      expect((run(service.updateZone('riyadh', { isActive: true })).value as RideZone).isActive).toBeTrue();
      const missing = run(service.updateZone('nowhere', { isActive: false })).error!;
      expect(missing.status).toBe(404);
      expect(missing.error.errorCode).toBe('ZONE_NOT_FOUND');
    }));

    it('checks category key, seats and order', fakeAsync(() => {
      const cat = { key: 'van', nameAr: 'فان', nameEn: 'Van', seats: 7, sortOrder: 5 };
      expect(run(service.createCategory({ ...cat, key: 'economy' })).error!.error.errorCode).toBe('CATEGORY_KEY_TAKEN');
      expect(run(service.createCategory({ ...cat, seats: 15 })).error!.error.errorCode).toBe('CATEGORY_SEATS_INVALID');
      expect(run(service.createCategory({ ...cat, sortOrder: 1001 })).error!.error.errorCode).toBe('CATEGORY_SORT_ORDER_INVALID');
      expect((run(service.createCategory(cat)).value as RideVehicleCategory).key).toBe('van');
      expect(run(service.updateCategory('nope', { seats: 4 })).error!.error.errorCode).toBe('CATEGORY_NOT_FOUND');
    }));
  });
});
