import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MonitoringService } from '../../services/monitoring.service';
import {
  EMPTY_STATS, MonitoringOverview, classifyError, clampHours, fillHourlySeries, healthOf, isDbBound, latencyPos,
  p95Level, slowCause, statsForArea, statusLevel,
} from './monitoring.model';
import { fmtMs, fmtPercent } from './monitoring-format';

describe('monitoring model helpers (TAS-2944)', () => {
  it('colours p95: green under 500ms, amber up to 2000ms, red above', () => {
    expect(p95Level(0)).toBe('good');
    expect(p95Level(499)).toBe('good');
    expect(p95Level(500)).toBe('warn');
    expect(p95Level(2000)).toBe('warn');
    expect(p95Level(2001)).toBe('bad');
  });

  it('falls back to 24 hours for anything the API would reject', () => {
    expect(clampHours(168)).toBe(168);
    expect(clampHours('6')).toBe(6);
    expect(clampHours(0)).toBe(24);
    expect(clampHours(337)).toBe(24);
    expect(clampHours('abc')).toBe(24);
  });

  it('reads the chosen app from areas[] and the totals for all apps', () => {
    const overview = {
      total: { area: 'All', requests: 100, p95Ms: 500 },
      areas: [{ area: 'Host', requests: 70, p95Ms: 750 }],
      series: [],
    } as unknown as MonitoringOverview;
    expect(statsForArea(overview, null).requests).toBe(100);
    expect(statsForArea(overview, 'Host').p95Ms).toBe(750);
    // An app with no traffic isn't in areas[]: zeros, not the totals.
    expect(statsForArea(overview, 'Partner').requests).toBe(0);
    expect(statsForArea(null, null).requests).toBe(0);
  });

  it('fills missing hours with zero points so the line never joins far-apart hours', () => {
    const filled = fillHourlySeries([
      { hourUtc: '2026-12-02T10:00:00Z', requests: 5, p95Ms: 100 },
      { hourUtc: '2026-12-02T08:00:00Z', requests: 3, p95Ms: 200 },
    ]);
    expect(filled.map(p => p.requests)).toEqual([3, 0, 5]);
    expect(filled[1].hourUtc).toBe('2026-12-02T09:00:00.000Z');
  });

  it('stretches the series to the period sent by the API', () => {
    const filled = fillHourlySeries(
      [{ hourUtc: '2026-12-02T09:00:00Z', requests: 1, p95Ms: 1 }],
      '2026-12-02T08:15:00Z', '2026-12-02T10:15:00Z',
    );
    expect(filled.length).toBe(3);
    expect(filled.map(p => p.requests)).toEqual([0, 1, 0]);
  });

  it('tells database-bound requests apart', () => {
    expect(isDbBound({ durationMs: 5000, sqlMs: 4000 })).toBeTrue();
    expect(isDbBound({ durationMs: 5000, sqlMs: 300 })).toBeFalse();
    expect(isDbBound({ durationMs: 0, sqlMs: 0 })).toBeFalse();
  });

  it('groups status codes', () => {
    expect(statusLevel(200)).toBe('ok');
    expect(statusLevel(404)).toBe('client');
    expect(statusLevel(503)).toBe('server');
  });

  it('classifies the API errors', () => {
    const e = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });
    expect(classifyError(e(404, 'MONITORING_DISABLED'))).toBe('disabled');
    expect(classifyError(e(400, 'MONITORING_FILTER_INVALID'))).toBe('filter');
    expect(classifyError(e(403))).toBe('forbidden');
    expect(classifyError(e(404))).toBe('generic');
    expect(classifyError(e(500))).toBe('generic');
  });

  it('places durations on the 10 ms – 10 s log scale', () => {
    expect(latencyPos(10)).toBe(0);
    expect(latencyPos(0)).toBe(0);
    expect(latencyPos(10_000)).toBe(100);
    expect(latencyPos(60_000)).toBe(100);
    expect(Math.round(latencyPos(500) * 10) / 10).toBe(56.6);
    expect(Math.round(latencyPos(2000) * 10) / 10).toBe(76.7);
  });

  it('rates the period health', () => {
    const base = { ...EMPTY_STATS, requests: 1000, p95Ms: 300 };
    expect(healthOf(base)).toBe('healthy');
    expect(healthOf({ ...base, p95Ms: 800 })).toBe('attention');
    expect(healthOf({ ...base, slowRequests: 1 })).toBe('attention');
    expect(healthOf({ ...base, p95Ms: 2500 })).toBe('critical');
    expect(healthOf({ ...base, errors5xx: 10 })).toBe('critical');
    expect(healthOf({ ...EMPTY_STATS })).toBe('healthy');
  });

  it('tells a database-bound API from a code-bound one', () => {
    expect(slowCause({ avgMs: 2100, avgSqlMs: 1400 })).toBe('db');
    expect(slowCause({ avgMs: 2100, avgSqlMs: 200 })).toBe('code');
  });

  it('formats durations and percentages', () => {
    expect(fmtMs(690, 'en')).toBe('690 ms');
    expect(fmtMs(1500, 'en')).toBe('1.5 s');
    expect(fmtMs(5410, 'en')).toBe('5.41 s');
    expect(fmtPercent(0.67, 'en')).toBe('0.67%');
  });
});

describe('MonitoringService', () => {
  let service: MonitoringService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(MonitoringService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks status without params', () => {
    service.status().subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/monitoring/status'));
    expect(req.request.params.keys()).toEqual([]);
    req.flush({ enabled: true });
  });

  it('sends hours to the overview', () => {
    service.overview(168).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/monitoring/overview'));
    expect(req.request.params.get('hours')).toBe('168');
    req.flush({});
  });

  it('leaves area and an empty search out for all apps', () => {
    service.routes({ hours: 24, area: '', sort: 'p95', search: '  ', limit: 50 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/monitoring/routes'));
    expect(req.request.params.has('area')).toBeFalse();
    expect(req.request.params.has('search')).toBeFalse();
    expect(req.request.params.get('sort')).toBe('p95');
    expect(req.request.params.get('limit')).toBe('50');
    req.flush({ items: [] });
  });

  it('sends one API to routes/detail, the route with its slashes', () => {
    service.routeDetail({ area: 'Host', method: 'GET', route: 'api/merchant/bookings' }, 6).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/monitoring/routes/detail'));
    expect(req.request.params.get('route')).toBe('api/merchant/bookings');
    expect(req.request.params.get('method')).toBe('GET');
    expect(req.request.params.get('area')).toBe('Host');
    expect(req.request.params.get('hours')).toBe('6');
    req.flush({});
  });

  it('pages the slow requests and trims the search', () => {
    service.slowRequests({ hours: 24, area: 'Client', search: ' 0HNQ:01 ', pageNumber: 2, pageSize: 20 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/monitoring/slow-requests'));
    expect(req.request.params.get('search')).toBe('0HNQ:01');
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    expect(req.request.params.get('area')).toBe('Client');
    req.flush({ items: [] });
  });
});
