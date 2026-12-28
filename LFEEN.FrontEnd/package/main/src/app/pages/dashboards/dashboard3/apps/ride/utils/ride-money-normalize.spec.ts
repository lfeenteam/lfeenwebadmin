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

  it('TAS-3739: reads the declarations count, 0 when an older relay leaves it out', () => {
    const p = toLedgerDrivers({ items: [{ driverId: 'd1', mismatchedDeclarationsLast30Days: 2 }, { driverId: 'd2' }, { driverId: 'd3', mismatchedDeclarationsLast30Days: -1 }] });
    expect(p.items.map((d) => d.mismatchedDeclarationsLast30Days)).toEqual([2, 0, 0]);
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
    // Counts the answer sends are kept; «الكل» it leaves out is the four statuses together (BUG-5056).
    expect(l.counts).toEqual({ outstanding: 5, open: 0, disputed: 2, paid: 0, waived: 0, all: 2 });
    expect(debtPaidPart(l.items[0])).toBe(400);
    const d = toRiderDebt({
      debtId: 'r2', amountHalalas: 1000, remainingHalalas: 0,
      payments: [{ amountHalalas: 1000, method: 'payment_link', recordedBy: 'lfeen-payments', paidAtUtc: '2026-12-13T08:22:00Z' }],
      decision: { decision: 'waive', note: 'n', decidedBy: 'منى' },
    })!;
    expect(d.payments[0].method).toBe('payment_link');
    expect(d.decision?.decision).toBe('waive');
  });

  describe('BUG-5056: the relay\'s real answers (REL-0923)', () => {
    const debtRow = {
      debt: { debtId: '1dfb9b83-0000-4000-8000-000000000001', statusKey: 'disputed', statusText: 'اعتراضك قيد المراجعة', reasonKey: 'trip_balance',
        amountHalalas: 1287, remainingHalalas: 1287, disputeReasonKey: 'paid_in_full' },
      riderName: 'راكبة لفين التجريبية',
    };

    it('reads the debts inside `debts` with the rider\'s name, and derives «all» and «outstanding»', () => {
      const l = toRiderDebtList({ counts: { disputed: 1, open: 0, paid: 0, waived: 0 }, debts: { items: [debtRow], totalCount: 1 } });
      expect(l.items.length).toBe(1);
      expect(l.totalCount).toBe(1);
      expect(l.items[0]).toEqual(jasmine.objectContaining({
        debtId: '1dfb9b83-0000-4000-8000-000000000001', riderName: 'راكبة لفين التجريبية', statusKey: 'disputed', amountHalalas: 1287, remainingHalalas: 1287,
      }));
      expect(l.counts).toEqual({ all: 1, outstanding: 1, open: 0, disputed: 1, paid: 0, waived: 0 });
      const l2 = toRiderDebtList({ counts: { open: 3, disputed: 2, paid: 4, waived: 1 }, debts: { items: [] } });
      expect(l2.counts.outstanding).toBe(5);
      expect(l2.counts.all).toBe(10);
    });

    it('still reads the older flat answer (items at the top, debts not wrapped)', () => {
      const l = toRiderDebtList({ items: [{ debtId: 'r1', amountHalalas: 500 }], totalCount: 1, counts: { open: 1 } });
      expect(l.items[0].debtId).toBe('r1');
      expect(l.items[0].riderName).toBeNull();
      expect(l.counts.outstanding).toBe(1);
    });

    it('reads a wrapped debt\'s details, and a decision sent as decidedBy / decisionNote / decidedAtUtc', () => {
      const d = toRiderDebt({ ...debtRow, decidedBy: 'Super Admin', decisionNote: 'راجعنا السجل', decidedAtUtc: '2026-12-24T10:00:00Z',
        payments: [{ amountHalalas: 100, recordedBy: 'Super Admin' }] })!;
      expect(d.debtId).toBe('1dfb9b83-0000-4000-8000-000000000001');
      expect(d.riderName).toBe('راكبة لفين التجريبية');
      expect(d.payments.length).toBe(1);
      expect(d.decision).toEqual({ decision: null, note: 'راجعنا السجل', decidedBy: 'Super Admin', atUtc: '2026-12-24T10:00:00Z' });
      // Undecided: no decision.
      expect(toRiderDebt(debtRow)!.decision).toBeNull();
    });

    it('reads the ledger\'s captain name, city, reports, flag and who recorded each entry (createdBy)', () => {
      const l = toDriverLedger({
        driverName: 'كابتن لفين التجريبي', cityCode: 'riyadh',
        debt: { balanceHalalas: 0, statusKey: 'ok', statusText: 'لا يوجد مبلغ يمنعك من العمل.' },
        unpaidReportsLast30Days: 1, isFlagged: true,
        entries: { items: [{ entryId: 'e1', kindKey: 'driver_payment', text: 'دفعة منك للفين', amountHalalas: 1000, createdBy: 'Super Admin' }], totalCount: 1 },
      });
      expect(l.driverName).toBe('كابتن لفين التجريبي');
      expect(l.cityCode).toBe('riyadh');
      expect(l.debt.unpaidReportsLast30Days).toBe(1);
      expect(l.debt.isFlagged).toBeTrue();
      expect(l.entries.items[0].recordedBy).toBe('Super Admin');
      // An older answer: the count and flag inside `debt`, recordedBy on the entry.
      const old = toDriverLedger({ debt: { unpaidReportsLast30Days: 2, isFlagged: true }, entries: { items: [{ amountHalalas: 1, recordedBy: 'lfeen-payments' }] } });
      expect(old.driverName).toBeNull();
      expect(old.debt.unpaidReportsLast30Days).toBe(2);
      expect(old.debt.isFlagged).toBeTrue();
      expect(old.entries.items[0].recordedBy).toBe('lfeen-payments');
    });

    it('BUG-5193: reads the relay\'s createdBy "system" as the system (null) and keeps an admin\'s name', () => {
      const l = toDriverLedger({
        entries: {
          items: [
            { entryId: 'e1', kindKey: 'cash_trip_commission', amountHalalas: -416, createdBy: 'system' },
            { entryId: 'e2', kindKey: 'card_trip_net', amountHalalas: 1968, createdBy: ' System ' },
            { entryId: 'e3', kindKey: 'rider_debt_paid', amountHalalas: 1259, createdBy: 'QA TAS-3823' },
            { entryId: 'e4', kindKey: 'driver_payment', amountHalalas: 1000, createdBy: 'lfeen-payments' },
            { entryId: 'e5', kindKey: 'driver_payment', amountHalalas: 1000, recordedBy: 'system' },
          ],
        },
      });
      expect(l.entries.items.map(e => e.recordedBy)).toEqual([null, null, 'QA TAS-3823', 'lfeen-payments', null]);
    });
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
