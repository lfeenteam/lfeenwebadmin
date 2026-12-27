import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../../../../environments/environment';
import { RideMoneyHttpService } from './ride-money.service';

describe('RideMoneyHttpService (TAS-3709): the relay routes', () => {
  let api: RideMoneyHttpService;
  let http: HttpTestingController;
  const base = `${environment.apiBaseUrl}/api/admin/ride`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [RideMoneyHttpService, provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(RideMoneyHttpService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists captains with the filter and page (no filter param for "all")', () => {
    api.drivers('debt', 2, 20).subscribe();
    const r = http.expectOne((req) => req.url === `${base}/driver-ledger/drivers`);
    expect(r.request.params.get('filter')).toBe('debt');
    expect(r.request.params.get('page')).toBe('2');
    r.flush({ items: [] });
    api.drivers('', 1, 20).subscribe();
    const r2 = http.expectOne((req) => req.url === `${base}/driver-ledger/drivers`);
    expect(r2.request.params.has('filter')).toBeFalse();
    r2.flush({ items: [] });
  });

  it('reads and writes a captain ledger, encoding the id, and passes requestId through', () => {
    let already = false;
    api.ledger('a/b', 1, 20).subscribe();
    http.expectOne((req) => req.url === `${base}/drivers/a%2Fb/ledger`).flush({ debt: {}, entries: { items: [] } });

    api.addPayment('d1', { amountHalalas: 5000, reference: null, note: 'تحويل بنكي', requestId: 'req-1' }).subscribe((l) => (already = l.alreadyRecorded));
    const pay = http.expectOne(`${base}/drivers/d1/ledger/payments`);
    expect(pay.request.method).toBe('POST');
    expect(pay.request.body).toEqual({ amountHalalas: 5000, reference: null, note: 'تحويل بنكي', requestId: 'req-1' });
    pay.flush({ debt: {}, entries: { items: [] }, alreadyRecorded: true });
    expect(already).toBeTrue();

    api.addAdjustment('d1', { amountHalalas: -500, note: 'تصحيح', requestId: 'req-2' }).subscribe();
    const adj = http.expectOne(`${base}/drivers/d1/ledger/adjustments`);
    expect(adj.request.body.amountHalalas).toBe(-500);
    adj.flush({ debt: {}, entries: { items: [] } });
  });

  it('riders debts: list by status, details, payment and decision', () => {
    api.riderDebts('disputed', 1, 20).subscribe();
    const list = http.expectOne((req) => req.url === `${base}/rider-debts`);
    expect(list.request.params.get('status')).toBe('disputed');
    list.flush({ items: [], counts: {} });

    let detail: string | null | undefined;
    api.riderDebt('r1').subscribe((d) => (detail = d?.debtId));
    http.expectOne(`${base}/rider-debts/r1`).flush({ debtId: 'r1' });
    expect(detail).toBe('r1');
    // BUG-5056: the details wrapped like a list row ({ debt, riderName }).
    let rider: string | null | undefined;
    api.riderDebt('r1').subscribe((d) => (rider = d?.riderName));
    http.expectOne(`${base}/rider-debts/r1`).flush({ debt: { debtId: 'r1' }, riderName: 'سارة' });
    expect(rider).toBe('سارة');

    let already = false;
    api.payRiderDebt('r1', { amountHalalas: 1000, reference: 'PAY-1' }).subscribe((w) => (already = w.alreadyRecorded));
    http.expectOne(`${base}/rider-debts/r1/payments`).flush({ debtId: 'r1', alreadyRecorded: true });
    expect(already).toBeTrue();

    api.decideRiderDebt('r1', { decision: 'reduce', amountHalalas: 500, note: 'n' }).subscribe();
    const dec = http.expectOne(`${base}/rider-debts/r1/decide`);
    expect(dec.request.body).toEqual({ decision: 'reduce', amountHalalas: 500, note: 'n' });
    dec.flush({});
  });

  it('debt limits: get, put platform, put / delete a zone (code in its own encoded segment)', () => {
    const body = { firstLimitHalalas: 7500, secondLimitHalalas: 15000, maxDebtAgeDays: 7 };
    api.limits().subscribe();
    http.expectOne(`${base}/debt-limits`).flush({ platform: {}, zones: [] });
    api.savePlatformLimit(body).subscribe();
    const p = http.expectOne(`${base}/debt-limits/platform`);
    expect(p.request.method).toBe('PUT');
    expect(p.request.body).toEqual(body);
    p.flush({ platform: body, zones: [] });
    api.saveZoneLimit('al riyadh', body).subscribe();
    expect(http.expectOne(`${base}/debt-limits/zones/al%20riyadh`).request.method).toBe('PUT');
    api.removeZoneLimit('riyadh').subscribe();
    const del = http.expectOne(`${base}/debt-limits/zones/riyadh`);
    expect(del.request.method).toBe('DELETE');
    del.flush(null);
  });

  it('trip fee rules: list with optional filters and create', () => {
    api.feeRules('riyadh', null).subscribe();
    const r = http.expectOne((req) => req.url === `${base}/trip-fee-rules`);
    expect(r.request.params.get('zone')).toBe('riyadh');
    expect(r.request.params.has('category')).toBeFalse();
    r.flush({ items: [] });
    api.createFeeRule({
      zoneCode: null, categoryKey: null, cancelFeeHalalas: 1000, cancelFreeMinutes: 2, waitPerMinuteHalalas: 100,
      waitFreeMinutes: 2, waitMaxMinutes: 10, driverSharePercent: 60, effectiveFromUtc: null,
    }).subscribe();
    const c = http.expectOne(`${base}/trip-fee-rules`);
    expect(c.request.method).toBe('POST');
    expect(c.request.body.driverSharePercent).toBe(60);
    c.flush({ ruleId: 'x', driverSharePercent: 60 });
  });
});
