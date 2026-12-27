import {
  defaultExportFileName, exportFileName, exportRangeProblem, financeFigures, moneyHolder, percentOf, percentText, reportsQuery, sar,
  toFinanceDashboard,
} from './ride-finance-normalize';

/** The QA check on the test site (22/12, period=week): 10 trips, cash 8 + transfer 2. */
const QA_WEEK = {
  period: 'week',
  fromUtc: '2026-12-15T21:00:00Z',
  toUtc: '2026-12-22T14:25:00Z',
  generatedAtUtc: '2026-12-22T14:25:00Z',
  money: {
    completedTrips: 10, fareHalalas: 42715, fareExcludingVatHalalas: 37138, vatHalalas: 5577,
    commissionHalalas: 5571, driverNetHalalas: 31567,
  },
  byPaymentMethod: [
    { paymentMethodKey: 'transfer', completedTrips: 2, fareHalalas: 8955, commissionHalalas: 1168, driverNetHalalas: 6619 },
    { paymentMethodKey: 'cash', completedTrips: 8, fareHalalas: 33760, commissionHalalas: 4403, driverNetHalalas: 24948 },
  ],
  ledger: { owedByDriversHalalas: 150000, driversOwing: 12, owedToDriversHalalas: 980000, driversOwed: 34 },
  riderDebts: {
    openAmountHalalas: 75000, openCount: 9,
    byReason: [
      { reasonKey: 'trip_fare', amountHalalas: 10000, count: 1 },
      { reasonKey: 'trip_balance', amountHalalas: 45000, count: 5 },
      { reasonKey: 'cancellation_fee', amountHalalas: 20000, count: 3 },
    ],
  },
  electronicPayments: { paidHalalas: 320000, paidCount: 28, pendingHalalas: 15000, pendingCount: 3, failedHalalas: 8000, failedCount: 2 },
};

describe('ride-finance-normalize (TAS-3724)', () => {
  describe('toFinanceDashboard', () => {
    it('reads the relay answer and orders methods (cash, transfer, card) and debt reasons', () => {
      const d = toFinanceDashboard(QA_WEEK);
      expect(d.money.fareHalalas).toBe(42715);
      expect(d.byPaymentMethod.map((m) => m.paymentMethodKey)).toEqual(['cash', 'transfer']);
      expect(d.riderDebts.byReason.map((r) => r.reasonKey)).toEqual(['trip_balance', 'cancellation_fee', 'trip_fare']);
      expect(d.ledger.driversOwed).toBe(34);
    });

    it('reads a partial or empty answer as zeros instead of failing', () => {
      const d = toFinanceDashboard({ money: { fareHalalas: '1500' }, byPaymentMethod: [{ fareHalalas: 5 }, null] });
      expect(d.money.fareHalalas).toBe(1500);
      expect(d.money.commissionHalalas).toBe(0);
      expect(d.byPaymentMethod).toEqual([]); // a row without its method key is dropped
      expect(d.riderDebts.byReason).toEqual([]);
      expect(toFinanceDashboard(null).electronicPayments.paidCount).toBe(0);
    });
  });

  describe('financeFigures', () => {
    it('derives the shares from the relay split (fare = VAT + commission + net)', () => {
      const d = toFinanceDashboard(QA_WEEK);
      const m = d.money;
      // The relay's own identities, checked by QA on the test site.
      expect(m.fareExcludingVatHalalas + m.vatHalalas).toBe(m.fareHalalas);
      expect(m.driverNetHalalas + m.commissionHalalas).toBe(m.fareExcludingVatHalalas);

      const f = financeFigures(d);
      expect(f.commissionShare).toBe(13); // 5571 / 42715
      expect(f.driverNetShare).toBe(73.9); // 31567 / 42715
      expect(f.vatShare).toBe(13.1); // 5577 / 42715
      expect(f.averageCommissionRate).toBe(15); // 5571 / 37138
      expect(f.methodShares).toEqual([{ key: 'cash', share: 79 }, { key: 'transfer', share: 21 }]);
      expect(f.paidRate).toBe(84.8); // 28 / 33 links
      expect(f.electronicCount).toBe(33);
      expect(f.ledgerNetHalalas).toBe(830000); // Lfeen owes captains 8,300.00
    });

    it('gives null (shown as "—") instead of NaN when there is nothing to divide by', () => {
      const f = financeFigures(toFinanceDashboard({}));
      expect(f.commissionShare).toBeNull();
      expect(f.averageCommissionRate).toBeNull();
      expect(f.paidRate).toBeNull();
      expect(percentText(f.paidRate)).toBe('—');
    });

    it('signs the ledger net: negative when captains owe Lfeen more than it owes them', () => {
      const d = toFinanceDashboard({ ledger: { owedByDriversHalalas: 900, owedToDriversHalalas: 100 } });
      expect(financeFigures(d).ledgerNetHalalas).toBe(-800);
    });
  });

  describe('TAS-3889: the three figures the relay sends (REL-0942)', () => {
    const withRelayFigures = (money: object, ledger: object, ep: object) => ({
      ...QA_WEEK,
      money: { ...QA_WEEK.money, ...money },
      ledger: { ...QA_WEEK.ledger, ...ledger },
      electronicPayments: { ...QA_WEEK.electronicPayments, ...ep },
    });

    it('uses the relay values over the page\'s own sums', () => {
      // Deliberately different from what the page would work out (15 / 84.8 / 830000).
      const d = toFinanceDashboard(withRelayFigures({ averageCommissionPercent: 14.9 }, { netHalalas: 829999 }, { paidRatePercent: 84.7 }));
      expect(d.money.averageCommissionPercent).toBe(14.9);
      expect(d.ledger.netHalalas).toBe(829999);
      expect(d.electronicPayments.paidRatePercent).toBe(84.7);
      const f = financeFigures(d);
      expect(f.averageCommissionRate).toBe(14.9);
      expect(f.paidRate).toBe(84.7);
      expect(f.ledgerNetHalalas).toBe(829999);
    });

    it('keeps the relay null ("nothing to divide by") as "—" without working it out again', () => {
      const d = toFinanceDashboard(withRelayFigures({ averageCommissionPercent: null }, { netHalalas: 0 }, { paidRatePercent: null }));
      const f = financeFigures(d);
      expect(f.averageCommissionRate).toBeNull();
      expect(f.paidRate).toBeNull();
      expect(percentText(f.paidRate)).toBe('—');
      expect(f.ledgerNetHalalas).toBe(0); // 0 from the relay is a real value, not a fallback
    });

    it('falls back to the page\'s own sums when an older relay leaves them out', () => {
      const d = toFinanceDashboard(QA_WEEK);
      expect('averageCommissionPercent' in d.money).toBeFalse();
      expect('netHalalas' in d.ledger).toBeFalse();
      expect('paidRatePercent' in d.electronicPayments).toBeFalse();
      const f = financeFigures(d);
      expect(f.averageCommissionRate).toBe(15);
      expect(f.paidRate).toBe(84.8);
      expect(f.ledgerNetHalalas).toBe(830000);
    });

    it('keeps the sign of a negative net and reads numbers sent as text', () => {
      const d = toFinanceDashboard(withRelayFigures({ averageCommissionPercent: '20.04' }, { netHalalas: -800 }, { paidRatePercent: '50' }));
      expect(d.ledger.netHalalas).toBe(-800);
      expect(d.money.averageCommissionPercent).toBe(20);
      expect(d.electronicPayments.paidRatePercent).toBe(50);
    });

    it('falls back instead of showing a wrong figure when a value is unreadable', () => {
      const d = toFinanceDashboard(withRelayFigures({ averageCommissionPercent: 'abc' }, { netHalalas: null }, { paidRatePercent: {} }));
      const f = financeFigures(d);
      expect(f.averageCommissionRate).toBe(15);
      expect(f.ledgerNetHalalas).toBe(830000);
      expect(f.paidRate).toBe(84.8);
    });
  });

  describe('reportsQuery (TAS-3889)', () => {
    it('asks for the custom range and adds zone / category only when picked', () => {
      expect(reportsQuery({ from: '2026-12-01', to: '2026-12-22', zone: null, category: null }))
        .toEqual({ period: 'custom', from: '2026-12-01', to: '2026-12-22' });
      expect(reportsQuery({ from: '2026-12-01', to: '2026-12-22', zone: 'riyadh', category: 'economy' }))
        .toEqual({ period: 'custom', from: '2026-12-01', to: '2026-12-22', zone: 'riyadh', category: 'economy' });
      expect(reportsQuery({ from: '2026-12-01', to: '2026-12-22', category: 'economy' }))
        .toEqual({ period: 'custom', from: '2026-12-01', to: '2026-12-22', category: 'economy' });
    });
  });

  it('formats halalas as riyals with two decimals', () => {
    expect(sar(740870)).toBe('7,408.70');
    expect(sar(0)).toBe('0.00');
    expect(sar(5)).toBe('0.05');
  });

  it('rounds percents to one decimal', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(5, 0)).toBeNull();
    expect(percentText(17.4)).toBe('17.4%');
    expect(percentText(20)).toBe('20.0%');
  });

  it('knows who holds the money of each method', () => {
    expect(moneyHolder('cash')).toBe('captain');
    expect(moneyHolder('transfer')).toBe('captain');
    expect(moneyHolder('card')).toBe('lfeen');
    expect(moneyHolder('wallet')).toBeNull();
  });

  describe('exports', () => {
    it('checks the range like the relay (dates, order, 366 days)', () => {
      expect(exportRangeProblem('2026-12-01', '2026-12-22')).toBeNull();
      expect(exportRangeProblem('2026-12-22', '2026-12-01')).toBe('order');
      expect(exportRangeProblem('2026-02-30', '2026-12-01')).toBe('invalid');
      expect(exportRangeProblem('2025-12-22', '2026-12-22')).toBeNull(); // exactly 366 days, both ends included
      expect(exportRangeProblem('2025-12-21', '2026-12-22')).toBe('tooLong'); // 367 days
    });

    it('uses the file name from Content-Disposition, else the relay pattern', () => {
      const filter = { from: '2026-12-01', to: '2026-12-22' };
      expect(exportFileName('attachment; filename="ride-finance-trips-2026-12-01-2026-12-22.csv"', 'trips', filter))
        .toBe('ride-finance-trips-2026-12-01-2026-12-22.csv');
      expect(exportFileName("attachment; filename*=UTF-8''ride%20finance.csv", 'trips', filter)).toBe('ride finance.csv');
      expect(exportFileName(null, 'rider-debts', filter)).toBe('ride-finance-rider-debts-2026-12-01-2026-12-22.csv');
      expect(defaultExportFileName('payments', {})).toBe('ride-finance-payments.csv');
    });
  });
});
