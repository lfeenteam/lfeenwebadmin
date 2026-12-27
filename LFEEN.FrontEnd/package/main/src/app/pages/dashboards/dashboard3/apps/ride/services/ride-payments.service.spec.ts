import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RidePaymentQuery } from '../interfaces/ride-payments.model';
import { RidePaymentsHttpService } from './ride-payments.service';

describe('RidePaymentsHttpService (TAS-3725): the relay routes', () => {
  let api: RidePaymentsHttpService;
  let http: HttpTestingController;
  const base = `${environment.apiBaseUrl}/api/admin/ride/payments`;
  const query = (o: Partial<RidePaymentQuery> = {}): RidePaymentQuery =>
    ({ status: 'all', purpose: 'all', from: null, to: null, search: '', page: 1, pageSize: 20, ...o });

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RidePaymentsHttpService, provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(RidePaymentsHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists with only the filters set ("all" and an empty search are left out)', () => {
    api.list(query()).subscribe();
    const r = http.expectOne((req) => req.url === base);
    expect(r.request.method).toBe('GET');
    expect(r.request.params.keys().sort()).toEqual(['page', 'pageSize']);
    r.flush({ counts: {}, payments: { items: [] } });
  });

  it('sends status, purpose, the Riyadh days and a trimmed search', () => {
    let total = -1;
    api.list(query({ status: 'paid', purpose: 'rider_debt', from: '2026-12-21', to: '2026-12-27', search: '  pi_Ahh2 ', page: 2 }))
      .subscribe((l) => (total = l.totalCount));
    const r = http.expectOne((req) => req.url === base);
    expect(r.request.params.get('status')).toBe('paid');
    expect(r.request.params.get('purpose')).toBe('rider_debt');
    expect(r.request.params.get('from')).toBe('2026-12-21');
    expect(r.request.params.get('to')).toBe('2026-12-27');
    expect(r.request.params.get('search')).toBe('pi_Ahh2');
    expect(r.request.params.get('page')).toBe('2');
    r.flush({ counts: { paid: 1 }, payments: { items: [], totalCount: 5 } });
    expect(total).toBe(5);
  });

  it('reads one payment, encoding its id', () => {
    let intent: string | null | undefined;
    api.get('a/b').subscribe((p) => (intent = p?.intentId));
    http.expectOne(`${base}/a%2Fb`).flush({ paymentId: 'a/b', intentId: 'pi_x', statusKey: 'paid' });
    expect(intent).toBe('pi_x');
  });

  it('runs the reconciliation for a window, or with no window (the API default)', () => {
    api.reconciliation('2026-12-27', '2026-12-27').subscribe();
    const r = http.expectOne((req) => req.url === `${base}/reconciliation`);
    expect(r.request.params.get('from')).toBe('2026-12-27');
    expect(r.request.params.get('to')).toBe('2026-12-27');
    r.flush({ healthy: true, checkedCount: 0, truncated: false, issues: [] });

    api.reconciliation(null, null).subscribe();
    const r2 = http.expectOne((req) => req.url === `${base}/reconciliation`);
    expect(r2.request.params.keys()).toEqual([]);
    r2.flush({ healthy: true, issues: [] });
  });
});
