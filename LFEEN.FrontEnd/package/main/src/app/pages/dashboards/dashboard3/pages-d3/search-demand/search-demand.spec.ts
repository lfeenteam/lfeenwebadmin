import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SearchDemandService } from '../../services/search-demand.service';
import {
  SearchDemandCity, addDays, availabilityGap, isOutsideCities, lastDays, periodDays, riyadhToday,
} from './search-demand.model';

describe('search-demand model helpers (TAS-2854)', () => {
  it('counts both ends of the period', () => {
    expect(periodDays('2026-11-01', '2026-11-30')).toBe(30);
    expect(periodDays('2026-11-30', '2026-11-30')).toBe(1);
    expect(periodDays('2025-12-31', '2026-12-31')).toBe(366);
  });

  it('builds the last N days ending today, both included', () => {
    expect(lastDays(30, '2026-12-02')).toEqual({ from: '2026-11-03', to: '2026-12-02' });
    expect(lastDays(7, '2026-03-02')).toEqual({ from: '2026-02-24', to: '2026-03-02' });
    expect(periodDays(lastDays(90, '2026-12-02').from, '2026-12-02')).toBe(90);
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('reads today in Riyadh, not in the browser zone', () => {
    // 2026-12-01 22:30 UTC = 2026-12-02 01:30 in Riyadh.
    expect(riyadhToday(Date.UTC(2026, 11, 1, 22, 30))).toBe('2026-12-02');
    // 2026-12-01 20:59 UTC = 23:59 in Riyadh, still the 1st.
    expect(riyadhToday(Date.UTC(2026, 11, 1, 20, 59))).toBe('2026-12-01');
  });

  it('splits zero-result searches between sales and merchants', () => {
    const stats = { searches: 6, zeroResultSearches: 3, noUnitsInAreaSearches: 2, zeroResultShare: 0.5, averageResults: 4.17 };
    expect(availabilityGap(stats)).toBe(1);
    expect(availabilityGap({ ...stats, noUnitsInAreaSearches: 5 })).toBe(0);
  });

  it('treats a null (or 0) cityId as outside Lfeen cities', () => {
    const city = { cityId: null } as SearchDemandCity;
    expect(isOutsideCities(city)).toBeTrue();
    expect(isOutsideCities({ ...city, cityId: 0 })).toBeTrue();
    expect(isOutsideCities({ ...city, cityId: 2 })).toBeFalse();
  });
});

describe('SearchDemandService', () => {
  let service: SearchDemandService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SearchDemandService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends no period when none is chosen (the API picks the last 30 days)', () => {
    service.getReport({ from: null, to: null }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/search-demand'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys()).toEqual([]);
    req.flush({});
  });

  it('sends from / to as plain days and keeps cityId=0', () => {
    service.getReport({ from: '2026-11-01', to: '2026-11-30', cityId: 0 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/search-demand'));
    expect(req.request.params.get('from')).toBe('2026-11-01');
    expect(req.request.params.get('to')).toBe('2026-11-30');
    expect(req.request.params.get('cityId')).toBe('0');
    req.flush({});
  });
});
