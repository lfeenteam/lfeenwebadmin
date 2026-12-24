import { HttpErrorResponse } from '@angular/common/http';
import {
  debtPaidPart, halalasToRiyals, riyalsToHalalas, toDebtLimits, toDriverLedger, toLedgerDrivers, toRiderDebt, toRiderDebtList,
  toTripFeeRules, wholeNumber,
} from './ride-money-normalize';
import { pageStatusOf, parseRideMoneyError } from './ride-money-errors';

describe('ride-money-normalize (TAS-3709)', () => {
  it('reads riyals typed by the admin as halalas (Arabic digits, separators, two decimals at most)', () => {
    expect(riyalsToHalalas('150')).toBe(15000);
    expect(riyalsToHalalas('150.5')).toBe(15050);
    expect(riyalsToHalalas('1,500.25')).toBe(150025);
    expect(riyalsToHalalas('١٢٫٥')).toBe(1250);
    expect(riyalsToHalalas('0.01')).toBe(1);
    expect(riyalsToHalalas('-4')).toBe(-400);
    expect(riyalsToHalalas('1.234')).toBeNull();
    expect(riyalsToHalalas('abc')).toBeNull();
    expect(riyalsToHalalas('')).toBeNull();
    expect(halalasToRiyals(-150025)).toBe('1,500.25');
    expect(wholeNumber('٧')).toBe(7);
    expect(wholeNumber('7.5')).toBeNull();
  });

  it('reads the captains list and drops rows without an id', () => {
    const p = toLedgerDrivers({
      items: [{ driverId: 'd1', name: 'أحمد', balanceHalalas: -7500, statusKey: 'cash_blocked', isFlagged: true, unpaidReportsLast30Days: 3 }, { name: 'no id' }],
      page: 2, pageSize: 20, totalCount: 21, hasMore: false,
    });
    expect(p.items.length).toBe(1);
    expect(p.items[0]).toEqual(jasmine.objectContaining({
      driverId: 'd1', name: 'أحمد', balanceHalalas: -7500, statusKey: 'cash_blocked', isFlagged: true, unpaidReportsLast30Days: 3,
    }));
    expect(p.page).toBe(2);
    expect(p.totalCount).toBe(21);
  });

  it('TAS-3710: reads the guide\'s captain row (driverName, cityCode, owesHalalas, oldestUnpaidAtUtc)', () => {
    const p = toLedgerDrivers({
      items: [
        { driverId: 'd1', driverName: 'أحمد', name: 'قديم', cityCode: 'riyadh', balanceHalalas: -522, owesHalalas: 522,
          oldestUnpaidAtUtc: '2026-12-15T09:00:00Z', statusKey: 'ok' },
        // Lfeen owes this captain: he owes nothing, whatever the balance.
        { driverId: 'd2', driverName: 'سالم', balanceHalalas: 3000 },
        // An older answer without owesHalalas: what he owes comes from the balance.
        { driverId: 'd3', name: 'خالد', balanceHalalas: -7500 },
      ],
    });
    expect(p.items[0].name).toBe('أحمد');
    expect(p.items[0].cityCode).toBe('riyadh');
    expect(p.items[0].owesHalalas).toBe(522);
    expect(p.items[0].oldestUnpaidAtUtc).toBe('2026-12-15T09:00:00Z');
    expect(p.items[1].owesHalalas).toBe(0);
    expect(p.items[1].cityCode).toBeNull();
    expect(p.items[2].name).toBe('خالد');
    expect(p.items[2].owesHalalas).toBe(7500);
  });

  it('reads a ledger with its debt and entries, and alreadyRecorded on a write', () => {
    const l = toDriverLedger({
      debt: { balanceHalalas: -522, owesHalalas: 522, statusKey: 'ok', statusText: 'لا يوجد مبلغ يمنعك من العمل.', firstLimitHalalas: 7500,
        secondLimitHalalas: 15000, warningFromHalalas: 6000, maxDebtAgeDays: 7, cashTripsAllowed: true, mayBeOnline: false },
      entries: { items: [{ entryId: 'e1', kindKey: 'cash_trip_commission', text: 'عمولة رحلة نقدية', amountHalalas: -522, tripId: 't1', recordedBy: null }], totalCount: 1 },
      alreadyRecorded: true,
    });
    expect(l.debt.owesHalalas).toBe(522);
    expect(l.debt.mayBeOnline).toBeFalse();
    expect(l.entries.items[0].amountHalalas).toBe(-522);
    expect(l.entries.items[0].recordedBy).toBeNull();
    expect(l.alreadyRecorded).toBeTrue();
    // A missing debt never breaks the page.
    expect(toDriverLedger({}).debt.owesHalalas).toBe(0);
  });

  it('reads riders debts with counts for every tab, and the paid part', () => {
    const l = toRiderDebtList({
      items: [{ debtId: 'r1', statusKey: 'disputed', reasonKey: 'trip_fare', amountHalalas: 1000, paidHalalas: 400, remainingHalalas: 600 }],
      counts: { outstanding: 5, disputed: 2 },
    });
    expect(l.items[0].reasonKey).toBe('trip_fare');
    expect(l.counts).toEqual({ outstanding: 5, open: 0, disputed: 2, paid: 0, waived: 0, all: 0 });
    expect(debtPaidPart(l.items[0])).toBe(400);
    const d = toRiderDebt({
      debtId: 'r2', amountHalalas: 1000, remainingHalalas: 0,
      payments: [{ amountHalalas: 1000, method: 'payment_link', recordedBy: 'lfeen-payments', paidAtUtc: '2026-12-13T08:22:00Z' }],
      decision: { decision: 'waive', note: 'n', decidedBy: 'منى' },
    })!;
    expect(d.payments[0].method).toBe('payment_link');
    expect(d.decision?.decision).toBe('waive');
  });

  it('reads the debt limits (zones sorted) and the fee rules', () => {
    const lim = toDebtLimits({
      platform: { firstLimitHalalas: 7500, secondLimitHalalas: 15000, maxDebtAgeDays: 7, isDefault: true, warningPercent: 80 },
      zones: [{ zoneCode: 'riyadh', firstLimitHalalas: 1, secondLimitHalalas: 2, maxDebtAgeDays: 3 }, { zoneCode: 'jeddah' }, { nope: 1 }],
    });
    expect(lim.platform.isDefault).toBeTrue();
    expect(lim.zones.map((z) => z.zoneCode)).toEqual(['jeddah', 'riyadh']);
    const rules = toTripFeeRules({ items: [{ ruleId: 'r', zoneCode: null, driverSharePercent: 60, isCurrent: true }, { ruleId: 'x' }] });
    expect(rules.length).toBe(1);
    expect(rules[0].waitMaxMinutes).toBe(60);
  });
});

describe('ride-money-errors (TAS-3709)', () => {
  const err = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

  it('shows the server message of RIDER_DEBT_BELOW_PAID under the amount, with the paid halalas', () => {
    const e = parseRideMoneyError(err(400, {
      errorCode: 'RIDER_DEBT_BELOW_PAID', message: 'دفع الراكب 10.00 ر.س من هذا الدين، فلا يمكن خفضه إلى أقل من ذلك.', data: { paidHalalas: 1000 },
    }));
    expect(e.target).toBe('amount');
    expect(e.serverMessage).toContain('10.00');
    expect(e.paidHalalas).toBe(1000);
  });

  it('maps the page states: Ride not configured, forbidden, not registered', () => {
    expect(pageStatusOf(parseRideMoneyError(err(404, { errorCode: 'RIDE_ADMIN_NOT_CONFIGURED' })))).toBe('unavailable');
    expect(pageStatusOf(parseRideMoneyError(err(403, null)))).toBe('forbidden');
    expect(pageStatusOf(parseRideMoneyError(err(409, { errorCode: 'DRIVER_REGISTRATION_NOT_STARTED' })))).toBe('notRegistered');
    expect(parseRideMoneyError(err(400, { errorCode: 'DRIVER_LEDGER_NOTE_REQUIRED' })).target).toBe('note');
    expect(parseRideMoneyError(err(409, { errorCode: 'RIDER_DEBT_NOT_DISPUTED' })).target).toBe('notDisputed');
    expect(parseRideMoneyError(err(0, null)).target).toBe('network');
  });
});
