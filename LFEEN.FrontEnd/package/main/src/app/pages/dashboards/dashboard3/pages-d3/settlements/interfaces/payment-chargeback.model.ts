// Bank chargebacks (BUG-1485) — mirrors /api/payment-chargebacks. Plain JSON (no data envelope).
// View: Settlements.View · record / resolve: Settlements.Execute.

export type ChargebackStatus = 'Open' | 'Won' | 'Lost' | (string & {});
export type ChargebackOutcome = 'Won' | 'Lost';

/** Where the chargeback stands in the merchant's payouts. */
export type ChargebackSettlementState =
  | 'AwaitingDeduction'
  | 'Deducted'
  | 'AwaitingReturn'
  | 'Returned'
  | 'NotDeducted'
  | (string & {});

export interface PaymentChargeback {
  id: string;
  accountId: string | null;
  merchantName: string | null;
  bookingId: string | null;
  bookingNumber: string | null;
  bookingPaymentId: string | null;
  paymentNumber: string | null;
  paymentMethod: string | null;
  paymentAmount: number | null;
  amount: number;
  currencyCode: string | null;
  reference: string;
  reason: string | null;
  disputedAtUtc: string | null;
  status: ChargebackStatus;
  recordedAtUtc: string;
  recordedByAdminName: string | null;
  resolvedAtUtc: string | null;
  resolvedByAdminName: string | null;
  resolutionNote: string | null;
  settlementState: ChargebackSettlementState | null;
  deductedInPayoutId: string | null;
  deductedFromPaymentLine: boolean;
  returnedInPayoutId: string | null;
}

export interface PaymentChargebackPage {
  items: PaymentChargeback[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  /** Across every open chargeback — not affected by the filters. */
  openCount: number;
  openAmount: number;
}

export interface PaymentChargebackQuery {
  status?: 'Open' | 'Won' | 'Lost';
  accountId?: string;
  /** Reference, booking number, payment number or merchant — matched by the API before paging (BUG-3627). */
  search?: string;
  pageNumber?: number;
  pageSize?: number;
}

/** One of paymentNumber / bookingPaymentId is required. */
export interface CreatePaymentChargebackRequest {
  paymentNumber?: string;
  bookingPaymentId?: string;
  amount: number;
  reference: string;
  reason?: string;
  disputedAtUtc?: string;
}

export interface ResolvePaymentChargebackRequest {
  outcome: ChargebackOutcome;
  note?: string;
}

export const CHARGEBACK_REFERENCE_MAX = 100;
export const CHARGEBACK_TEXT_MAX = 500;
export const CHARGEBACK_PAGE_SIZE = 20;

/** Status pill tone: Open orange, Won green, Lost red (guide §1.1). */
export const CHARGEBACK_STATUS_TONE: Record<string, 'warn' | 'ok' | 'bad'> = {
  Open: 'warn',
  Won: 'ok',
  Lost: 'bad'
};
