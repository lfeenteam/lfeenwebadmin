import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MonitoringService } from '../../services/monitoring.service';
import {
  EMPTY_STATS, MonitoringOverview, classifyError, clampHours, fillHourlySeries, healthOf, isDbBound, latencyPos,
  p95Level, slowCause, statsForArea, statusLevel,
} from './monitoring.model';
import { AXIS_LABEL_GAP, axisLabelsForWidth, countAxis, fmtDayLabel, fmtMs, fmtPercent } from './monitoring-format';
import { sendAnnotationsBack } from './monitoring-chart/monitoring-chart.component';

describe('slow zone behind the series (BUG-4997)', () => {
  const svg = (inner: string) => {
    const el = document.createElement('div');
    el.innerHTML = `<svg><g class="apexcharts-inner">${inner}</g></svg>`;
    return el;
  };
  const order = (el: Element) =>
    Array.from(el.querySelector('.apexcharts-inner')!.children).map(c => c.getAttribute('class')!.split(' ')[0]);

  it('moves the y annotations (the opaque 2 s zone) behind the first series, above the grid', () => {
    const el = svg(
      '<g class="apexcharts-grid"></g><g class="apexcharts-bar-series apexcharts-plot-series"></g>' +
      '<g class="apexcharts-line-series apexcharts-plot-series"></g><g class="apexcharts-xaxis"></g>' +
      '<g class="apexcharts-yaxis-annotations"></g><g class="apexcharts-point-annotations"></g>',
    );
    sendAnnotationsBack({ el });
    expect(order(el)).toEqual([
      'apexcharts-grid', 'apexcharts-yaxis-annotations', 'apexcharts-bar-series',
      'apexcharts-line-series', 'apexcharts-xaxis', 'apexcharts-point-annotations',
    ]);
    // A second draw event changes nothing.
    sendAnnotationsBack({ el });
    expect(order(el)[1]).toBe('apexcharts-yaxis-annotations');
  });

  it('does nothing without a chart, series or annotations', () => {
    expect(() => sendAnnotationsBack(null)).not.toThrow();
    expect(() => sendAnnotationsBack({})).not.toThrow();
    const el = svg('<g class="apexcharts-grid"></g><g class="apexcharts-yaxis-annotations"></g>');
    sendAnnotationsBack({ el });
    expect(order(el)).toEqual(['apexcharts-grid', 'apexcharts-yaxis-annotations']);
  });
});

describe('requests axis of the hourly chart (BUG-4997)', () => {
  const ticks = (a: { max: number; tickAmount: number }) =>
    Array.from({ length: a.tickAmount + 1 }, (_, i) => (a.max / a.tickAmount) * i);

  it('counts 0…5 by one for one or two requests (was 0/1.25/2.5/3.75/5)', () => {
    expect(countAxis(1)).toEqual({ max: 5, tickAmount: 5 });
    expect(countAxis(2)).toEqual({ max: 5, tickAmount: 5 });
    expect(ticks(countAxis(2))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('keeps the 25% headroom and the old round tops on busy charts', () => {
    expect(countAxis(132)).toEqual({ max: 200, tickAmount: 4 });
    expect(countAxis(30)).toEqual({ max: 40, tickAmount: 4 });
    expect(countAxis(5000)).toEqual({ max: 8000, tickAmount: 4 });
  });

  it('never gives a fractional tick, whatever the busiest hour', () => {
    for (let n = 0; n <= 5000; n++) {
      const a = countAxis(n);
      expect(a.max).toBeGreaterThanOrEqual(Math.max(4, n) * 1.25);
      expect(a.tickAmount).toBeGreaterThanOrEqual(1);
      expect(a.tickAmount).toBeLessThanOrEqual(5);
      expect(ticks(a).every(Number.isInteger)).withContext(`busiest ${n}`).toBeTrue();
    }
  });

  it('falls back to 0…5 for an empty or broken series', () => {
    expect(countAxis(0)).toEqual({ max: 5, tickAmount: 5 });
    expect(countAxis(NaN)).toEqual({ max: 5, tickAmount: 5 });
  });
});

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

describe('x-axis labels of the hourly chart (BUG-3871)', () => {
  // `count` hourly points ending at 2026-12-16 20:00 UTC (23:00 Riyadh).
  const hourly = (count: number) => {
    const end = Date.parse('2026-12-16T20:00:00Z');
    return Array.from({ length: count }, (_, i) => ({ hourUtc: new Date(end - (count - 1 - i) * 3_600_000).toISOString() }));
  };
  // A fixed, font-independent width: ~6.5 px a character (11px Cairo is about that).
  const measure = (t: string) => t.length * 6.5;
  const shownIdx = (labels: string[]) => labels.map((l, i) => (l ? i : -1)).filter(i => i >= 0);

  /** Every pair of neighbouring labels has the free gap between them. */
  const fits = (labels: string[], plotWidth: number) => {
    const px = plotWidth / labels.length;
    const idx = shownIdx(labels);
    return idx.every((i, k) => k === 0 || (i - idx[k - 1]) * px >= measure(labels[idx[k - 1]]) / 2 + measure(labels[i]) / 2 + AXIS_LABEL_GAP / 2);
  };

  for (const lang of ['ar', 'en']) {
    for (const hours of [24, 48, 168, 336]) {
      it(`never crowds the axis: ${hours} h, ${lang}, from phone to desktop`, () => {
        for (const width of [200, 250, 300, 500, 800, 1100, 1400]) {
          const labels = axisLabelsForWidth(hourly(hours), lang, width, measure);
          expect(labels.length).withContext(`${width}px`).toBe(hours);
          expect(shownIdx(labels).length).withContext(`${width}px`).toBeGreaterThan(0);
          if (shownIdx(labels).length > 1) expect(fits(labels, width)).withContext(`${width}px`).toBeTrue();
        }
      });
    }
  }

  it('24 hours on a phone (~200px): 3–4 hour labels on round hours', () => {
    const labels = axisLabelsForWidth(hourly(24), 'en', 200, measure);
    const idx = shownIdx(labels);
    expect(idx.length).toBeGreaterThanOrEqual(2);
    expect(idx.length).toBeLessThanOrEqual(4);
    // Evenly spaced.
    const steps = idx.slice(1).map((i, k) => i - idx[k]);
    expect(new Set(steps).size).toBe(1);
    // Hour only, no day.
    labels.filter(Boolean).forEach(l => expect(l).not.toMatch(/Dec/));
  });

  it('24 hours on a desktop: many labels, like before', () => {
    expect(shownIdx(axisLabelsForWidth(hourly(24), 'en', 1100, measure)).length).toBeGreaterThanOrEqual(8);
  });

  it('7 and 14 days on a phone: the day only, at most 4 labels, at Riyadh midnight', () => {
    for (const hours of [168, 336]) {
      const points = hourly(hours);
      const labels = axisLabelsForWidth(points, 'en', 200, measure);
      const idx = shownIdx(labels);
      expect(idx.length).toBeGreaterThanOrEqual(2);
      expect(idx.length).toBeLessThanOrEqual(4);
      idx.forEach(i => {
        expect(labels[i]).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/); // "Dec 3"
        expect(new Date(points[i].hourUtc).getUTCHours()).toBe(21); // 00:00 Riyadh
      });
    }
  });

  it('an empty series has no labels, a zero width still gives a sparse axis', () => {
    expect(axisLabelsForWidth([], 'ar', 300, measure)).toEqual([]);
    expect(shownIdx(axisLabelsForWidth(hourly(168), 'ar', 0, measure)).length).toBeLessThanOrEqual(1);
  });

  it('formats a day label without the hour', () => {
    expect(fmtDayLabel('2026-12-03T09:00:00Z', 'en')).toBe('Dec 3');
    expect(fmtDayLabel('2026-12-03T09:00:00Z', 'ar')).toContain('3');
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
