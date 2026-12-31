import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RideDemandMapApi, RideDemandMapHttpService } from './ride-demand-map.service';

describe('RideDemandMapHttpService (TAS-4211)', () => {
  const base = `${environment.apiBaseUrl}/api/admin/ride`;
  let api: RideDemandMapApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: RideDemandMapApi, useClass: RideDemandMapHttpService }],
    });
    api = TestBed.inject(RideDemandMapApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks the relay with every filter', () => {
    let minutes = 0;
    api.load({ zone: 'riyadh', category: 'economy', minutes: 30 }).subscribe((m) => (minutes = m.minutes));
    const req = http.expectOne((r) => r.url === `${base}/demand-map`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('zone')).toBe('riyadh');
    expect(req.request.params.get('category')).toBe('economy');
    expect(req.request.params.get('minutes')).toBe('30');
    req.flush({ minutes: 30, summary: {}, cells: [] });
    expect(minutes).toBe(30);
  });

  it('leaves zone and category out for "all"', () => {
    api.load({ zone: null, category: null, minutes: 15 }).subscribe();
    const req = http.expectOne((r) => r.url === `${base}/demand-map`);
    expect(req.request.params.has('zone')).toBeFalse();
    expect(req.request.params.has('category')).toBeFalse();
    expect(req.request.params.get('minutes')).toBe('15');
    req.flush({});
  });

  it('offers active zones only; a refused list leaves the filter empty', () => {
    let codes: string[] = [];
    api.zones().subscribe((z) => (codes = z.map((x) => x.code)));
    http.expectOne(`${base}/zones`).flush([
      { code: 'riyadh', nameAr: 'الرياض', isActive: true },
      { code: 'dammam', nameAr: 'الدمام', isActive: false },
      { code: 'jeddah', nameAr: 'جدة' },
    ]);
    expect(codes).toEqual(['riyadh', 'jeddah']);

    let cats: unknown[] | null = null;
    api.categories().subscribe((c) => (cats = c));
    http.expectOne(`${base}/vehicle-categories`).flush(null, { status: 403, statusText: 'Forbidden' });
    expect(cats as unknown).toEqual([]);
  });
});
