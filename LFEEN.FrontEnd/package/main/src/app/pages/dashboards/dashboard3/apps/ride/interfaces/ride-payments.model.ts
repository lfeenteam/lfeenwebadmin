import { RideMoneyPage } from './ride-money.model';

/**
 * TAS-3725 (Figma A-025 / A-026 / A-035): Ride's electronic payment links through Lfeen Payments, read only
 * (RideFinance.View). One row of ride.RidePayments per link: what it pays toward (a captain's debt or a
 * rider's debt), who paid, how much, the gateway intent (pi_…) and its result. Relay api/admin/ride/payments.
 */

export type RidePaymentStatus = 'pending' | 'paid' | 'failed' | 'canceled' | 'expired';
export const RIDE_PAYMENT_STATUSES: RidePaymentStatus[] = ['pending', 'paid', 'failed', 'canceled', 'expired'];

export type RidePaymentStatusFilter = RidePaymentStatus | 'all';
export const RIDE_PAYMENT_STATUS_FILTERS: RidePaymentStatusFilter[] = ['all', ...RIDE_PAYMENT_STATUSES];

export type RidePaymentPurpose = 'driver_debt' | 'rider_debt';
export type RidePaymentPurposeFilter = RidePaymentPurpose | 'all';
export const RIDE_PAYMENT_PURPOSE_FILTERS: RidePaymentPurposeFilter[] = ['all', 'driver_debt', 'rider_debt'];

/** The list's period: none (every payment), Riyadh today, the last 7 / 30 Riyadh days, or a custom range. */
export type RidePaymentPeriod = 'all' | 'today' | 'week' | 'month' | 'custom';
export const RIDE_PAYMENT_PERIODS: RidePaymentPeriod[] = ['all', 'today', 'week', 'month', 'custom'];

/** The reconciliation's window (Riyadh days). The API's own default (nothing sent) is the last 30 days. */
export type RideReconciliationPeriod = 'today' | 'yesterday' | 'week' | 'month';
export const RIDE_RECONCILIATION_PERIODS: RideReconciliationPeriod[] = ['today', 'yesterday', 'week', 'month'];

export const RIDE_PAYMENTS_RULES = {
  pageSize: 20,
  /** The API refuses a longer search (MONEY_FILTER_INVALID). */
  searchMax: 100,
} as const;

/** Lfeen Payments' own current answer for one payment, asked live by the API (details only, never stored). */
export interface RidePaymentGateway {
  /** The intent's status at Lfeen Payments: succeeded, processing, requires_payment_method, canceled, … */
  status: string;
  amountHalalas: number;
  amountReceivedHalalas: number;
  paidAtUtc: string | null;
  failureCode: string | null;
}

export interface RidePayment {
  paymentId: string;
  purposeKey: RidePaymentPurpose | string;
  payerUserId: string | null;
  payerName: string | null;
  /** driver_debt: the captain who pays. rider_debt: the captain of the debt's trip, when known. */
  driverId: string | null;
  driverName: string | null;
  riderDebtId: string | null;
  statusKey: RidePaymentStatus | string;
  /** The server's own text (written for the payer); shown only for a key the admin has no label for. */
  statusText: string | null;
  amountHalalas: number;
  currency: string;
  intentId: string | null;
  expiresAtUtc: string | null;
  paidAtUtc: string | null;
  /** Paid after the debt was already settled: support must refund it. 0 = none. */
  excessHalalas: number;
  failureCode: string | null;
  lastCheckedAtUtc: string | null;
  createdAtUtc: string | null;
  /** The captain's ledger entry this payment produced once paid (a repayment, or a commission share). */
  driverLedgerEntryId: string | null;
  /** The rider-debt payment this payment produced once paid. */
  riderDebtPaymentId: string | null;
  /** Details only (null on the list, or when Lfeen Payments couldn't be asked). */
  gateway: RidePaymentGateway | null;
}

export type RidePaymentCounts = Record<RidePaymentStatusFilter, number>;

/** The list page; `counts` cover every payment whatever the filters, so the tabs stay steady. */
export interface RidePaymentList extends RideMoneyPage<RidePayment> {
  counts: RidePaymentCounts;
}

export interface RidePaymentQuery {
  status: RidePaymentStatusFilter;
  purpose: RidePaymentPurposeFilter;
  /** yyyy-MM-dd, Riyadh days; both null = no period. */
  from: string | null;
  to: string | null;
  search: string;
  page: number;
  pageSize: number;
}

export type RidePaymentIssueKind = 'amount_mismatch' | 'status_mismatch' | 'pending_too_long' | 'excess_not_refunded';

export interface RidePaymentIssue {
  paymentId: string;
  kind: RidePaymentIssueKind | string;
  /** The server's own sentence for it. */
  text: string | null;
  ourStatusKey: string;
  ourAmountHalalas: number;
  gatewayStatus: string | null;
  gatewayAmountHalalas: number | null;
  excessHalalas: number | null;
}

export interface RidePaymentReconciliation {
  healthy: boolean;
  /** How many paid payments were asked at Lfeen Payments. */
  checkedCount: number;
  /** More paid payments than the API asks about in one request: narrow the period to check them all. */
  truncated: boolean;
  issues: RidePaymentIssue[];
}
