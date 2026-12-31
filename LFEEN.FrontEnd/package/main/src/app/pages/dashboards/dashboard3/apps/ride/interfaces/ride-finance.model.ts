/**
 * TAS-3724: Lfeen Ride's finance overview (design A-024) and its CSV reports (A-037), relayed by the
 * admin API (GET api/admin/ride/finance-dashboard, RideFinance.View, read only). Every amount is in
 * halalas (100 = 1 SAR); the page divides by 100 to show riyals.
 */

/** `today` = since Riyadh midnight; `week` / `month` = the last 7 / 30 days; `custom` needs from + to. */
export type RideFinancePeriod = 'today' | 'week' | 'month' | 'custom';

export const RIDE_FINANCE_PERIODS: RideFinancePeriod[] = ['today', 'week', 'month', 'custom'];

export interface RideFinanceQuery {
  period: RideFinancePeriod;
  /** yyyy-MM-dd (Riyadh day); only with period = custom. */
  from?: string | null;
  /** yyyy-MM-dd (Riyadh day, included); only with period = custom. */
  to?: string | null;
  /**
   * TAS-3889: quote zone code and vehicle category key, the same meaning as the exports. They narrow
   * money, byPaymentMethod and electronicPayments; ledger and riderDebts stay an unfiltered snapshot.
   */
  zone?: string | null;
  category?: string | null;
}

/** The completed trips of the period that carry a money split (TAS-3683). */
export interface RideFinanceMoney {
  completedTrips: number;
  fareHalalas: number;
  fareExcludingVatHalalas: number;
  vatHalalas: number;
  commissionHalalas: number;
  driverNetHalalas: number;
  /**
   * TAS-3889: commission ÷ fare before VAT × 100, one decimal, from the relay; null when the fare is 0.
   * Left out (undefined) by a relay older than REL-0942, and then the page works it out itself.
   */
  averageCommissionPercent?: number | null;
}

export type RidePaymentMethodKey = 'cash' | 'transfer' | 'card' | string;

export interface RideFinanceByMethod {
  paymentMethodKey: RidePaymentMethodKey;
  completedTrips: number;
  fareHalalas: number;
  commissionHalalas: number;
  driverNetHalalas: number;
}

/** The captains' ledgers as of now (not limited to the period). */
export interface RideFinanceLedger {
  /** Sum of the negative balances, as a positive number: what captains owe Lfeen. */
  owedByDriversHalalas: number;
  driversOwing: number;
  /** Sum of the positive balances: what Lfeen owes captains (card trips, mostly). */
  owedToDriversHalalas: number;
  driversOwed: number;
  /**
   * TAS-3889: owedToDrivers − owedByDrivers from the relay (> 0 Lfeen owes captains). Left out by a
   * relay older than REL-0942, and then the page works it out itself.
   */
  netHalalas?: number;
}

export type RideRiderDebtReason = 'trip_balance' | 'cancellation_fee' | 'trip_fare' | string;

export interface RideFinanceDebtReason {
  reasonKey: RideRiderDebtReason;
  amountHalalas: number;
  count: number;
}

/** Riders' open (or disputed) debts as of now (not limited to the period). */
export interface RideFinanceRiderDebts {
  openAmountHalalas: number;
  openCount: number;
  byReason: RideFinanceDebtReason[];
}

/** Payment links (TAS-3717) created in the period. `failed` = failed + canceled + expired. */
export interface RideFinanceElectronicPayments {
  paidHalalas: number;
  paidCount: number;
  pendingHalalas: number;
  pendingCount: number;
  failedHalalas: number;
  failedCount: number;
  /**
   * TAS-3889: paid ÷ (paid + pending + failed) × 100 by count, from the relay; null when there are no
   * links. Left out by a relay older than REL-0942, and then the page works it out itself.
   */
  paidRatePercent?: number | null;
}

export interface RideFinanceDashboard {
  period: string;
  fromUtc: string | null;
  toUtc: string | null;
  generatedAtUtc: string | null;
  money: RideFinanceMoney;
  byPaymentMethod: RideFinanceByMethod[];
  ledger: RideFinanceLedger;
  riderDebts: RideFinanceRiderDebts;
  electronicPayments: RideFinanceElectronicPayments;
  /** TAS-4090: refunds sent in the period; left out by a relay older than it (the card then hides). */
  refunds?: RideFinanceRefunds;
}

/**
 * TAS-4090: riders' trip refunds sent in the period (counted when sent, not when asked), from
 * ride.TripRefunds. captainBorneHalalas = what actually came off captains' ledgers (may be less
 * than the share asked at approval).
 */
export interface RideFinanceRefunds {
  cardRefundedHalalas: number;
  pointsRefundedHalalas: number;
  captainBorneHalalas: number;
}

/** The four CSV reports (A-037), each under …/finance-dashboard/export/{kind}. */
export type RideFinanceExportKind = 'trips' | 'ledger' | 'rider-debts' | 'payments';

export const RIDE_FINANCE_EXPORTS: RideFinanceExportKind[] = ['trips', 'ledger', 'rider-debts', 'payments'];

export interface RideFinanceExportFilter {
  /** yyyy-MM-dd; the API defaults to the last 30 days when both are left out. */
  from?: string | null;
  to?: string | null;
  /** Quote zone code (e.g. riyadh). */
  zone?: string | null;
  /** Vehicle category key (e.g. economy). */
  category?: string | null;
}

export interface RideFinanceFile {
  blob: Blob;
  fileName: string;
}

export const RIDE_FINANCE_RULES = {
  /** The longest export range the API accepts (days, both ends included). */
  exportMaxDays: 366,
  /** The export range the API uses when none is sent; the page starts on the same one. */
  exportDefaultDays: 30,
} as const;
