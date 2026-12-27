import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { environment } from '../../../../../../../environments/environment';
import { RideFinanceDashboard } from '../interfaces/ride-finance.model';
import { financeFigures } from '../utils/ride-finance-normalize';
import { RideFinanceHttpService, RideFinanceLocalService } from './ride-finance.service';

describe('RideFinanceHttpService (TAS-3724 / TAS-3889): the dashboard query', () => {
  let api: RideFinanceHttpService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/admin/ride/finance-dashboard`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideFinanceHttpService, provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(RideFinanceHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends only the period when no zone or category is picked (unchanged for the overview)', () => {
    api.dashboard({ period: 'week' }).subscribe();
    const r = http.expectOne((req) => req.url === url);
    expect(r.request.params.keys()).toEqual(['period']);
    expect(r.request.params.get('period')).toBe('week');
    r.flush({});
  });

  it('sends the custom range with the zone and category when picked', () => {
    api.dashboard({ period: 'custom', from: '2026-12-01', to: '2026-12-22', zone: 'riyadh', category: 'economy' }).subscribe();
    const r = http.expectOne((req) => req.url === url);
    expect(r.request.params.get('from')).toBe('2026-12-01');
    expect(r.request.params.get('to')).toBe('2026-12-22');
    expect(r.request.params.get('zone')).toBe('riyadh');
    expect(r.request.params.get('category')).toBe('economy');
    r.flush({});
  });

  it('leaves out an empty zone / category', () => {
    api.dashboard({ period: 'custom', from: '2026-12-01', to: '2026-12-22', zone: null, category: '' }).subscribe();
    const r = http.expectOne((req) => req.url === url);
    expect(r.request.params.has('zone')).toBeFalse();
    expect(r.request.params.has('category')).toBeFalse();
    r.flush({});
  });

  it('reads the three figures from the relay answer', () => {
    let d: RideFinanceDashboard | undefined;
    api.dashboard({ period: 'today' }).subscribe((x) => (d = x));
    http.expectOne((req) => req.url === url).flush({
      money: { fareExcludingVatHalalas: 1000, commissionHalalas: 200, averageCommissionPercent: 20 },
      ledger: { owedByDriversHalalas: 500, owedToDriversHalalas: 100, netHalalas: -400 },
      electronicPayments: { paidCount: 0, pendingCount: 0, failedCount: 0, paidRatePercent: null },
    });
    const f = financeFigures(d!);
    expect(f.averageCommissionRate).toBe(20);
    expect(f.ledgerNetHalalas).toBe(-400);
    expect(f.paidRate).toBeNull();
  });
});

describe('RideFinanceLocalService (TAS-3889): behaves like the relay', () => {
  const local = new RideFinanceLocalService();
  const run = <T>(o: Observable<T>) => {
    let value: T | undefined;
    let error: HttpErrorResponse | undefined;
    o.subscribe({ next: (v) => (value = v), error: (e) => (error = e) });
    tick(400);
    return { value, error };
  };

  it('narrows the money by zone and keeps the ledgers unfiltered', fakeAsync(() => {
    const all = run(local.dashboard({ period: 'week' })).value!;
    const riyadh = run(local.dashboard({ period: 'week', zone: 'riyadh' })).value!;
    expect(riyadh.money.fareHalalas).toBeLessThan(all.money.fareHalalas);
    expect(riyadh.ledger).toEqual(all.ledger);
    expect(riyadh.riderDebts).toEqual(all.riderDebts);
    expect(riyadh.money.averageCommissionPercent).toBe(20);
    expect(riyadh.ledger.netHalalas).toBe(830000);
  }));

  it('refuses an unknown zone with 404 ZONE_NOT_FOUND and an unknown category with 400 CATEGORY_NOT_AVAILABLE', fakeAsync(() => {
    const zone = run(local.dashboard({ period: 'week', zone: 'cairo' })).error!;
    expect(zone.status).toBe(404);
    expect(zone.error.errorCode).toBe('ZONE_NOT_FOUND');
    const cat = run(local.exportCsv('trips', { category: 'bus' })).error!;
    expect(cat.status).toBe(400);
    expect(cat.error.errorCode).toBe('CATEGORY_NOT_AVAILABLE');
  }));
});
