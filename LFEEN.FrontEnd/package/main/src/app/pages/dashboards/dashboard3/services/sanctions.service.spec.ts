import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from 'src/environments/environment';
import { SanctionsService } from './sanctions.service';

describe('SanctionsService (TAS-2552)', () => {
  let service: SanctionsService;
  let http: HttpTestingController;
  const api = `${environment.apiBaseUrl}/api`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SanctionsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lifts a merchant sanction through the account URL (not /api/sanctions/{id}/lift)', () => {
    service.lift('Merchant', 'acc-1', 10, 'appeal').subscribe();
    const req = http.expectOne(`${api}/accounts/acc-1/sanctions/10/lift`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ reason: 'appeal' });
    req.flush({});
  });

  it('lifts a client sanction through the client URL', () => {
    service.lift('Client', 'user-1', 22, 'appeal').subscribe();
    const req = http.expectOne(`${api}/clients/user-1/sanctions/22/lift`);
    expect(req.request.method).toBe('POST');
    req.flush({});
  });

  it('maps the merchant preview onto the shared shape', () => {
    let result: any;
    service.preview('Merchant', 'acc-1', 'Suspension').subscribe(p => (result = p));
    http.expectOne(`${api}/accounts/acc-1/sanctions/preview?level=Suspension`).flush({
      accountId: 'acc-1', level: 'Suspension', bookingsToCancel: 2, refundTotal: 750, currencyCode: 'SAR',
      staysInProgress: 1, payoutsWillBeHeld: true, payoutsAlreadyOnHold: false, currentSanction: null,
    });
    expect(result.bookingsCount).toBe(2);
    expect(result.refundTotal).toBe(750);
    expect(result.payoutsWillBeHeld).toBeTrue();
    expect(result.alsoHostMember).toBeFalse();
  });

  it('maps the client preview onto the shared shape', () => {
    let result: any;
    service.preview('Client', 'u', 'Ban').subscribe(p => (result = p));
    http.expectOne(`${api}/clients/u/sanctions/preview?level=Ban`).flush({
      userId: 'u', level: 'Ban', upcomingBookings: 1, upcomingRefundTotal: 400, currencyCode: 'SAR',
      staysInProgress: 1, alsoHostMember: true, currentSanction: null,
    });
    expect(result.bookingsCount).toBe(1);
    expect(result.refundTotal).toBe(400);
    expect(result.alsoHostMember).toBeTrue();
    expect(result.payoutsWillBeHeld).toBeFalse();
  });

  it('releases payouts without a body', () => {
    service.releasePayouts('acc-1').subscribe();
    const req = http.expectOne(`${api}/accounts/acc-1/sanctions/release-payouts`);
    expect(req.request.body).toBeNull();
    req.flush(true);
  });

  it('sends only the filters that are set to the merchant log', () => {
    service.log('Merchant', { status: 'active', level: '', search: '  ', targetId: 'acc-1', pageNumber: 2, pageSize: 20 }).subscribe();
    const req = http.expectOne(r => r.url === `${api}/sanctions`);
    expect(req.request.params.get('status')).toBe('active');
    expect(req.request.params.has('level')).toBeFalse();
    expect(req.request.params.has('search')).toBeFalse();
    expect(req.request.params.get('accountId')).toBe('acc-1');
    expect(req.request.params.get('pageNumber')).toBe('2');
    req.flush({ items: [], pageNumber: 2, pageSize: 20, totalCount: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false });
  });

  it('uses /api/clients/sanctions and userId for the client log', () => {
    service.log('Client', { targetId: 'u', pageNumber: 1, pageSize: 20 }).subscribe();
    const req = http.expectOne(r => r.url === `${api}/clients/sanctions`);
    expect(req.request.params.get('userId')).toBe('u');
    req.flush({ items: [], pageNumber: 1, pageSize: 20, totalCount: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false });
  });
});
