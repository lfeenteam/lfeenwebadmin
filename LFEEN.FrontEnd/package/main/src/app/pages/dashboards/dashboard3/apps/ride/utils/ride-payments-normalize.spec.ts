import { gatewayMatches, toPaymentCounts, toPaymentList, toReconciliation, toRidePayment } from './ride-payments-normalize';
import { paymentPeriodRange, reconciliationRange, rideRoot, d3Root, shortIntent } from '../pages/payments/ride-payments-format';

/** One AdminPaymentDto as Ride answers it (camelCase), details read. */
const raw = (o: Record<string, unknown> = {}) => ({
  paymentId: '6f0c2e1a-0000-4000-8000-000000000001',
  purposeKey: 'rider_debt',
  payerUserId: 'u1',
  payerName: 'سارة القحطاني',
  driverId: null,
  driverName: null,
  riderDebtId: 'd-3311',
  statusKey: 'paid',
  statusText: 'تم الدفع',
  amountHalalas: 1500,
  amount: 15,
  currency: 'SAR',
  intentId: 'pi_71b0e2f8a14',
  checkoutUrl: 'https://pay.example/x',
  expiresAtUtc: '2026-12-27T08:00:00Z',
  paidAtUtc: '2026-12-27T07:02:00Z',
  excessHalalas: 1500,
  failureCode: null,
  lastCheckedAtUtc: '2026-12-27T07:03:00Z',
  createdAtUtc: '2026-12-26T15:21:00Z',
  driverLedgerEntryId: null,
  riderDebtPaymentId: null,
  gateway: { status: 'succeeded', amountHalalas: 1500, amountReceivedHalalas: 1500, paidAtUtc: '2026-12-27T07:02:00Z', failureCode: null },
  ...o,
});

describe('Ride payments normalize (TAS-3725)', () => {
  it('reads one payment with every field the API sends', () => {
    const p = toRidePayment(raw())!;
    expect(p.paymentId).toBe('6f0c2e1a-0000-4000-8000-000000000001');
    expect(p.purposeKey).toBe('rider_debt');
    expect(p.statusKey).toBe('paid');
    expect(p.amountHalalas).toBe(1500);
    expect(p.excessHalalas).toBe(1500);
    expect(p.intentId).toBe('pi_71b0e2f8a14');
    expect(p.riderDebtId).toBe('d-3311');
    expect(p.gateway).toEqual({ status: 'succeeded', amountHalalas: 1500, amountReceivedHalalas: 1500, paidAtUtc: '2026-12-27T07:02:00Z', failureCode: null });
  });

  it('never breaks on a missing or odd field', () => {
    expect(toRidePayment(null)).toBeNull();
    expect(toRidePayment({ statusKey: 'paid' })).toBeNull();
    const p = toRidePayment({ paymentId: 'x', amount: 12.5, excessHalalas: -3, gateway: { amountHalalas: 1 } })!;
    expect(p.amountHalalas).toBe(1250);
    expect(p.excessHalalas).toBe(0);
    expect(p.gateway).toBeNull();
    expect(p.statusKey).toBe('');
    expect(p.currency).toBe('SAR');
  });

  it('unwraps a { success, data } body', () => {
    expect(toRidePayment({ success: true, data: raw() })?.intentId).toBe('pi_71b0e2f8a14');
  });

  it('reads the list: counts of every status (0 when missing) and «all» as their sum', () => {
    const l = toPaymentList({
      counts: { canceled: 1, expired: 1 },
      payments: { items: [raw(), { bad: true }], page: 2, pageSize: 1, totalCount: 2, hasMore: false },
    });
    expect(l.items.length).toBe(1);
    expect(l.page).toBe(2);
    expect(l.pageSize).toBe(1);
    expect(l.totalCount).toBe(2);
    expect(l.counts).toEqual({ all: 2, pending: 0, paid: 0, failed: 0, canceled: 1, expired: 1 });
    expect(toPaymentCounts({ all: 9, paid: 3 }).all).toBe(9);
    expect(toPaymentList(null).items).toEqual([]);
  });

  it('reads the reconciliation; healthy only when nothing is listed', () => {
    const r = toReconciliation({
      healthy: false, checkedCount: 200, truncated: true,
      issues: [
        { paymentId: 'p1', kind: 'status_mismatch', text: 'x', ourStatusKey: 'paid', ourAmountHalalas: 1000, gatewayStatus: 'processing', gatewayAmountHalalas: 0 },
        { paymentId: 'p2', kind: 'excess_not_refunded', text: 'y', ourStatusKey: 'paid', ourAmountHalalas: 500, excessHalalas: 500 },
        { kind: 'pending_too_long' },
      ],
    });
    expect(r.healthy).toBeFalse();
    expect(r.checkedCount).toBe(200);
    expect(r.truncated).toBeTrue();
    expect(r.issues.map((i) => i.kind)).toEqual(['status_mismatch', 'excess_not_refunded']);
    expect(r.issues[0].gatewayAmountHalalas).toBe(0);
    expect(r.issues[1].excessHalalas).toBe(500);
    expect(r.issues[1].gatewayStatus).toBeNull();
    expect(toReconciliation({ healthy: true, checkedCount: 3, issues: [] }).healthy).toBeTrue();
    // A "healthy" answer that still lists something is not shown as healthy.
    expect(toReconciliation({ healthy: true, issues: [{ paymentId: 'p', kind: 'pending_too_long' }] }).healthy).toBeFalse();
  });

  it('compares Ride with Lfeen Payments: paid ⇔ succeeded with the same amount received', () => {
    const p = toRidePayment(raw())!;
    expect(gatewayMatches(p)).toBeTrue();
    expect(gatewayMatches({ ...p, gateway: { ...p.gateway!, amountReceivedHalalas: 1000 } })).toBeFalse();
    expect(gatewayMatches({ ...p, gateway: { ...p.gateway!, status: 'processing' } })).toBeFalse();
    expect(gatewayMatches({ ...p, statusKey: 'pending' })).toBeFalse();
    expect(gatewayMatches({ ...p, statusKey: 'pending', gateway: { ...p.gateway!, status: 'requires_payment_method' } })).toBeTrue();
    expect(gatewayMatches({ ...p, gateway: null })).toBeNull();
  });
});

describe('Ride payments format (TAS-3725)', () => {
  it('turns a period into Riyadh days', () => {
    expect(paymentPeriodRange('all', '2026-12-27')).toEqual({ from: null, to: null });
    expect(paymentPeriodRange('today', '2026-12-27')).toEqual({ from: '2026-12-27', to: '2026-12-27' });
    expect(paymentPeriodRange('week', '2026-12-27')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(paymentPeriodRange('month', '2026-12-27')).toEqual({ from: '2026-11-28', to: '2026-12-27' });
    expect(reconciliationRange('yesterday', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
    expect(reconciliationRange('today', '2026-12-27')).toEqual({ from: '2026-12-27', to: '2026-12-27' });
  });

  it('finds the Ride root and Core root of the current URL, keeping the language', () => {
    expect(rideRoot('/ar/d3/ride/payments/abc?x=1')).toBe('/ar/d3/ride');
    expect(rideRoot('/en/d3/ride/reconciliation')).toBe('/en/d3/ride');
    expect(d3Root('/ar/d3/ride/payments/abc')).toBe('/ar/d3');
  });

  it('shortens a long intent id and keeps a short one', () => {
    expect(shortIntent('pi_8f21a6d0c90e1234')).toBe('pi_8f21a6…1234');
    expect(shortIntent('pi_abc')).toBe('pi_abc');
    expect(shortIntent(null)).toBe('—');
  });
});
