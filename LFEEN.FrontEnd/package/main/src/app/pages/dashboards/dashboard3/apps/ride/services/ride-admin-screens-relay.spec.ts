import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RideExpiryPage, RideFareSimulation } from '../interfaces/ride-admin-screens.model';
import { parseLatLng, rideErrorCode, toExpiryPage, toFareSimulation } from '../utils/ride-admin-screens-normalize';
import { RideDocumentExpiryHttpService } from './ride-document-expiry.service';
import { RideFareSimulationHttpService } from './ride-fare-simulation.service';

/** A row as the Ride API sends it (AdminExpiringDocumentItem, TAS-3728). */
const ROW = {
  driverId: 'b1c2', driverNameAr: 'حسن', driverNameEn: 'Hassan', plateNumber: 'ABC 123', documentTypeKey: 'vehicle_insurance',
  expiresOn: '2027-01-02', daysLeft: 4, isExpired: false, vehicleId: 'v9', hasPendingRenewal: true, isOnline: true, cityZoneCode: 'riyadh',
};

/** The answer seen on test (Riyadh / economy, 14.4 km, 15 min, the Riyadh v1 fee rule). */
const SIM = {
  zoneCode: 'riyadh', categoryKey: 'economy', distanceMeters: 14400, durationSeconds: 900, isRouteEstimate: false,
  baseFareHalalas: 700, distanceHalalas: 2200, timeHalalas: 520, minimumApplied: false, fareHalalas: 3420, fareRiyals: 34.2,
  commissionRuleId: 3, commissionHalalas: 446, driverNetHalalas: 2528, fareExcludingVatHalalas: 2974, vatHalalas: 446,
  hasFeeRule: true, cancelFeeHalalas: 500, cancelFreeMinutes: 1, waitPerMinuteHalalas: 100, waitFreeMinutes: 1, waitMaxMinutes: 10,
  feeDriverSharePercent: 80,
};

describe('TAS-3728 relay reading (document-expiry, pricing-rules/simulate)', () => {
  it('reads a document-expiry page with the new row fields', () => {
    const p = toExpiryPage({ items: [ROW], pageNumber: 1, pageSize: 20, totalCount: 1, totalPages: 1, expiredCount: 0, expiringSoonCount: 1 });
    expect(p.totalCount).toBe(1);
    expect(p.expiringSoonCount).toBe(1);
    expect(p.items[0]).toEqual(jasmine.objectContaining({
      driverId: 'b1c2', documentTypeKey: 'vehicle_insurance', hasPendingRenewal: true, isOnline: true, cityZoneCode: 'riyadh', daysLeft: 4,
    }));
  });

  it('unwraps the Ride envelope, skips rows without a driver, and never invents counts', () => {
    const p = toExpiryPage({ success: true, data: { items: [ROW, { documentTypeKey: 'x' }], totalCount: 1 } });
    expect(p.items.length).toBe(1);
    expect(p.expiredCount).toBe(0);
    expect(toExpiryPage(null)).toEqual(jasmine.objectContaining({ items: [], totalCount: 0, totalPages: 0 }));
  });

  it('reads the simulation with commission, VAT, the captain net and the fee rule', () => {
    const s = toFareSimulation(SIM) as RideFareSimulation;
    expect(s.fareHalalas).toBe(3420);
    expect(s.vatHalalas).toBe(446);
    expect(s.driverNetHalalas).toBe(2528);
    expect(s.commissionRuleId).toBe('3');
    expect(s.hasFeeRule).toBeTrue();
    expect(s.cancelFeeHalalas).toBe(500);
    expect(s.feeDriverSharePercent).toBe(80);
  });

  it('a simulation with no fare is null (no made-up price); no fee rule reads as zeros', () => {
    expect(toFareSimulation({ zoneCode: 'riyadh' })).toBeNull();
    const s = toFareSimulation({ data: { ...SIM, hasFeeRule: false, cancelFeeHalalas: 0 } }) as RideFareSimulation;
    expect(s.hasFeeRule).toBeFalse();
    expect(s.cancelFeeHalalas).toBe(0);
  });

  it('reads the error code and parses a pasted point', () => {
    expect(rideErrorCode(new HttpErrorResponse({ status: 400, error: { errorCode: 'FARE_NOT_AVAILABLE' } }))).toBe('FARE_NOT_AVAILABLE');
    expect(rideErrorCode(new Error('x'))).toBeNull();
    expect(parseLatLng(' 24.7136, 46.6753 ')).toEqual({ lat: 24.7136, lng: 46.6753 });
    expect(parseLatLng('24.7136 46.6753')).toEqual({ lat: 24.7136, lng: 46.6753 });
    expect(parseLatLng('24.7136،46.6753')).toEqual({ lat: 24.7136, lng: 46.6753 });
    expect(parseLatLng('91, 46')).toBeNull();
    expect(parseLatLng('riyadh')).toBeNull();
  });
});

describe('RideDocumentExpiryHttpService / RideFareSimulationHttpService (TAS-3728)', () => {
  let http: HttpTestingController;
  const base = `${environment.apiBaseUrl}/api/admin/ride`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [RideDocumentExpiryHttpService, RideFareSimulationHttpService, provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('document-expiry sends withinDays and only the filters set', () => {
    const api = TestBed.inject(RideDocumentExpiryHttpService);
    api.list({ withinDays: 7 }).subscribe();
    const bare = http.expectOne((r) => r.url === `${base}/document-expiry`);
    expect(bare.request.method).toBe('GET');
    expect(bare.request.params.keys()).toEqual(['withinDays']);
    bare.flush({ items: [] });

    let page: RideExpiryPage | undefined;
    api.list({ withinDays: 30, type: 'vehicle_inspection', city: 'jeddah', pageNumber: 2, pageSize: 20 }).subscribe((p) => (page = p));
    const r = http.expectOne((x) => x.url === `${base}/document-expiry`);
    expect(r.request.params.get('withinDays')).toBe('30');
    expect(r.request.params.get('type')).toBe('vehicle_inspection');
    expect(r.request.params.get('city')).toBe('jeddah');
    expect(r.request.params.get('pageNumber')).toBe('2');
    r.flush({ items: [ROW], totalCount: 21, totalPages: 2, expiredCount: 3, expiringSoonCount: 18 });
    expect(page?.items.length).toBe(1);
    expect(page?.expiredCount).toBe(3);
  });

  it('zones fall back to an empty list without RideZones.View', () => {
    let zones: unknown[] | undefined;
    TestBed.inject(RideDocumentExpiryHttpService).zones().subscribe((z) => (zones = z));
    http.expectOne(`${base}/zones`).flush({}, { status: 403, statusText: 'Forbidden' });
    expect(zones).toEqual([]);
  });

  it('simulate is a GET with the two points and the category (nothing is created)', () => {
    let sim: RideFareSimulation | null | undefined;
    TestBed.inject(RideFareSimulationHttpService)
      .simulate({ pickup: { lat: 24.6907, lng: 46.6852 }, dropoff: { lat: 24.8106, lng: 46.6106 }, categoryKey: 'economy' })
      .subscribe((s) => (sim = s));
    const r = http.expectOne((x) => x.url === `${base}/pricing-rules/simulate`);
    expect(r.request.method).toBe('GET');
    expect(r.request.params.get('pickupLatitude')).toBe('24.6907');
    expect(r.request.params.get('pickupLongitude')).toBe('46.6852');
    expect(r.request.params.get('dropoffLatitude')).toBe('24.8106');
    expect(r.request.params.get('dropoffLongitude')).toBe('46.6106');
    expect(r.request.params.get('categoryKey')).toBe('economy');
    r.flush(SIM);
    expect(sim?.fareHalalas).toBe(3420);
  });

  describe('TAS-3994: stops', () => {
    const trip = { pickup: { lat: 24.7136, lng: 46.6753 }, dropoff: { lat: 24.74, lng: 46.7 }, categoryKey: 'economy' };

    it('without stops the request is exactly the one before (no stop params at all)', () => {
      TestBed.inject(RideFareSimulationHttpService).simulate({ ...trip, stops: [] }).subscribe();
      const r = http.expectOne((x) => x.url === `${base}/pricing-rules/simulate`);
      expect(r.request.params.keys()).toEqual(['pickupLatitude', 'pickupLongitude', 'dropoffLatitude', 'dropoffLongitude', 'categoryKey']);
      r.flush(SIM);
    });

    it('sends the stops in order as stop1… stopN, each lat with its lng', () => {
      TestBed.inject(RideFareSimulationHttpService)
        .simulate({ ...trip, stops: [{ lat: 24.7225, lng: 46.6835 }, { lat: 24.7318, lng: 46.6912 }] })
        .subscribe();
      const r = http.expectOne((x) => x.url === `${base}/pricing-rules/simulate`);
      expect(r.request.params.get('stop1Latitude')).toBe('24.7225');
      expect(r.request.params.get('stop1Longitude')).toBe('46.6835');
      expect(r.request.params.get('stop2Latitude')).toBe('24.7318');
      expect(r.request.params.get('stop2Longitude')).toBe('46.6912');
      expect(r.request.params.has('stop3Latitude')).toBeFalse();
      expect(r.request.params.get('pickupLatitude')).toBe('24.7136');
      r.flush(SIM);
    });

    it('never sends more than the API\'s 3 stops', () => {
      const s = { lat: 24.72, lng: 46.68 };
      TestBed.inject(RideFareSimulationHttpService).simulate({ ...trip, stops: [s, s, s, s] }).subscribe();
      const r = http.expectOne((x) => x.url === `${base}/pricing-rules/simulate`);
      expect(r.request.params.has('stop3Latitude')).toBeTrue();
      expect(r.request.params.has('stop4Latitude')).toBeFalse();
      r.flush(SIM);
    });
  });
});
