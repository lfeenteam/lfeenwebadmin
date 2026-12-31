// Mirrors the /api/settlements payloads. Any `...Utc` timestamp is UTC but comes
// without a trailing `Z` — always parse it with parseApiUtc().

export type SettlementStatus =
  | 'Pending'
  | 'Processing'
  | 'Completed'
  | 'PartiallyCompleted'
  | 'Failed'
  | 'OnHold'
  | (string & {});

export interface Settlement {
  id: string;
  accountId: string;
  merchantName: string | null;
  payoutReference: string;
  bankTransferReference: string | null;
  grossAmount: number;
  platformFee: number;
  netAmount: number;
  currencyCode: string;
  status: SettlementStatus;
  periodStartUtc: string;
  periodEndUtc: string;
  /** Always null in the list response — only the detail endpoint returns it. */
  notes: string | null;
  createdAtUtc: string;
  processedAtUtc: string | null;
  completedAtUtc: string | null;
  lastActionByAdminUserId: string | null;
  lastActionByAdminName: string | null;
  lastActionAtUtc: string | null;
  transferredAmount: number | null;
  partialSettlementReason: string | null;
  originatingPayoutId: string | null;
  receiptUrl: string | null;
  receiptUploadedAtUtc: string | null;
  /**
   * TAS-2552: every payout of this merchant is held by a platform suspension / ban until an
   * admin releases them from the merchant's page. Doesn't change `status` — never infer it from there.
   */
  accountPayoutsOnHold?: boolean;
  /**
   * BUG-4158: when this payout started waiting, the same date the summary's
   * oldestOutstandingPayoutAgeHours is measured from (a remainder counts from its chain's first
   * payout, not its own createdAtUtc). Null when the payout isn't outstanding; missing on older APIs.
   */
  outstandingSinceUtc?: string | null;
}

export interface SettlementList {
  items: Settlement[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
  summary?: SettlementSummary | null;
}

/** Overview figures for the stats cards — returned with every list page. */
export interface SettlementSummary {
  oldestOutstandingPayoutAgeHours: number | null;
  /** BUG-4158: the payout oldestOutstandingPayoutAgeHours belongs to (missing on older APIs). */
  oldestOutstandingPayoutId?: string | null;
  oldestOutstandingPayoutReference?: string | null;
  averageNetAmount: number | null;
  totalPendingAmount: number | null;
  currencyCode: string | null;
}

export interface SettlementListResult {
  items: Settlement[];
  summary: SettlementSummary | null;
}

export interface SettlementBank {
  iban: string | null;
  beneficiaryName: string | null;
  bankName: string | null;
  swiftCode: string | null;
}

export interface SettlementEntry {
  id: string;
  bookingPaymentId: string;
  bookingNumber: string | null;
  grossAmount: number;
  feeAmount: number;
  netAmount: number;
  currencyCode: string;
  /** The booking was refunded after its payout was settled — the line claws that amount back (BUG-1482). */
  isRefundAfterSettlement?: boolean;
  /** BUG-4114: a booking-extension payment — `bookingNumber` is already the original booking's. */
  isExtension?: boolean;
  /** BUG-4114: a payment shared by a group — every booking number of it (`bookingNumber` = the first). */
  groupBookingNumbers?: string[] | null;
}

/**
 * BUG-1485: a chargeback settled in this payout. `amount` is signed: negative = deducted from the
 * merchant, positive = returned. Deduction / Return are in grossAmount / netAmount but NOT in
 * `entries`; PaymentLineReduction is already inside its payment line — never add it again.
 */
export type SettlementChargebackKind = 'Deduction' | 'Return' | 'PaymentLineReduction' | (string & {});

export interface SettlementChargeback {
  chargebackId?: string | null;
  bookingId?: string | null;
  bookingNumber: string | null;
  bookingPaymentId?: string | null;
  kind: SettlementChargebackKind;
  amount: number;
  reference: string | null;
  status: string | null;
  currencyCode?: string | null;
}

/**
 * BUG-3877 / TAS-2959: a discount the platform funds on the merchant's behalf (a platform offer
 * and/or a group coupon). `amount` = offerAmount + groupCouponAmount, is credited to the merchant
 * and is in grossAmount / netAmount (no platform fee on it) but NOT in `entries`.
 */
export interface SettlementPlatformFundedDiscount {
  bookingNumber: string | null;
  offerId?: number | null;
  offerAmount?: number | null;
  groupCouponAmount?: number | null;
  amount: number;
  currencyCode?: string | null;
}

export interface SettlementDetail extends Settlement {
  /** Detail endpoint only — the list response doesn't carry it. */
  hostName: string | null;
  bank: SettlementBank | null;
  bankInfoStatus: string | null;
  contactPhoneNumber: string | null;
  /**
   * When `isRemainder` is true these are the ORIGINAL payout's bookings (and the period is the
   * original's too) — never sum them as the remainder amount; that is `remainderAmount`.
   */
  entries: SettlementEntry[];
  /** BUG-1485; absent on an older API. */
  chargebacks?: SettlementChargeback[] | null;
  /** BUG-3877 (TAS-2959); absent on an older API. */
  platformFundedDiscounts?: SettlementPlatformFundedDiscount[] | null;

  // ── Remainder of a partial transfer (BUG-1489 / TAS-3075). Absent on an older API. ──
  isRemainder?: boolean;
  /** payoutReference of the payout whose partial transfer left this remainder. */
  originatingPayoutReference?: string | null;
  /** Id of that original payout — opens its details. */
  originalPayoutId?: string | null;
  /** What the original payout owed in full. */
  originalNetAmount?: number | null;
  /** What was actually sent on the original payout. */
  previouslyTransferredAmount?: number | null;
  /** The partial-transfer reason recorded on the original payout. */
  originatingPartialReason?: string | null;
  /** What is still owed — this payout's own amount. */
  remainderAmount?: number | null;
}

/** Response of execute / fail / retry / receipt — has no `id` and no `netAmount`. */
export interface SettlementActionResult {
  payoutReference: string;
  status: SettlementStatus;
  bankTransferReference: string | null;
  notes: string | null;
  processedAtUtc: string | null;
  completedAtUtc: string | null;
  lastActionByAdminUserId: string | null;
  lastActionByAdminName: string | null;
  lastActionAtUtc: string | null;
  transferredAmount: number | null;
  partialSettlementReason: string | null;
  originatingPayoutId: string | null;
  receiptUrl: string | null;
  receiptUploadedAtUtc: string | null;
}

export interface ExecuteSettlementRequest {
  bankTransferReference: string;
  /** bank.iban exactly as GET /api/settlements/{id} returned it — the backend 409s if it no longer matches. */
  confirmedIban: string;
  transferredAmount?: number;
  partialReason?: string;
  note?: string;
}

// ── Recalculation (BUG-1482) ──────────────────────────────────
// A refund that lands after a payout was settled is deducted from the next payout;
// the affected payout has to be recalculated before it can be executed.

export type RecalculationAdjustmentKind = 'RefundAfterPayout' | 'RefundAfterSettlement' | (string & {});

export interface RecalculationAdjustment {
  kind: RecalculationAdjustmentKind;
  /** The payout line this adjusts; null = the recalculation adds a new line. */
  entryId?: string | null;
  /** TAS-3848: the booking this line belongs to (same shape as blockerDetails); absent on an older API. */
  bookingId?: string | null;
  bookingNumber?: string | null;
  bookingPaymentId?: string | null;
  oldGross?: number | null;
  oldFee?: number | null;
  oldNet?: number | null;
  newGross?: number | null;
  newFee?: number | null;
  newNet?: number | null;
}

/** GET {id}/recalculation (dry run, saves nothing) and POST {id}/recalculate share this shape. */
export interface PayoutRecalculation {
  payoutReference: string;
  status: SettlementStatus;
  oldGross: number;
  oldFee: number;
  oldNet: number;
  newGross: number;
  newFee: number;
  newNet: number;
  adjustments: RecalculationAdjustment[];
  /**
   * Non-empty = the recalculation can't be applied yet. Legacy technical texts
   * ("CancellationRefundJob 62 (ManualReview) on booking <GUID>") — kept by the core for
   * compatibility; `blockerDetails` carries the same blockers, structured and localized.
   */
  blockers: RecalculationBlocker[];
  /** Structured blockers (TAS-2255 / BUG-2205); absent on an older core. */
  blockerDetails?: PayoutBlocker[] | null;
  applied: boolean;
  hasChanges: boolean;
}

export type RecalculationBlocker = string | { message?: string | null; code?: string | null };

/**
 * A refund still open on one of the payout's bookings. `message` comes localized by
 * Accept-Language (PAYOUT_BLOCKER_{TYPE}_{STATUS}) and names the booking number, not its GUID.
 */
export interface PayoutBlocker {
  code?: string | null;
  /** e.g. Cancellation / ListingBan — which refunds page resolves it. */
  refundType?: string | null;
  /** Refund job status, e.g. ManualReview / Pending. */
  status?: string | null;
  refundJobId?: number | null;
  bookingId?: string | null;
  bookingNumber?: string | null;
  message?: string | null;
}

/**
 * One payout returned by GET recalculation-preview. When the item carries its dry-run
 * result (hasChanges / blockers) the list can tell "needs recalculation" from "on hold".
 */
export interface RecalculationPreviewItem {
  payoutId?: string | null;
  id?: string | null;
  payoutReference?: string | null;
  hasChanges?: boolean | null;
  blockers?: RecalculationBlocker[] | null;
  blockerDetails?: PayoutBlocker[] | null;
}

/**
 * What a payout listed by recalculation-preview actually needs, from its dry run (guide §4.1):
 * - `needed`  — totals change: recalculate before executing ("Needs recalculation"). Blockers,
 *               if any, are shown in the dialog and lock Apply.
 * - `onHold`  — blockers and nothing to change: a refund on one of its bookings is still
 *               running ("Refund in progress") — wait, recalculating won't help.
 * - `none`    — nothing changes and nothing blocks: execute as normal.
 */
export type RecalculationState = 'needed' | 'onHold' | 'none';

export function recalculationStateOf(result: {
  hasChanges?: boolean | null;
  blockers?: RecalculationBlocker[] | null;
  blockerDetails?: PayoutBlocker[] | null;
}): RecalculationState {
  const blocked = (result.blockers ?? []).some(b => !!(typeof b === 'string' ? b.trim() : (b?.message || b?.code)))
    || (result.blockerDetails ?? []).some(b => !!(b?.message || b?.code || b?.refundJobId));
  if (result.hasChanges === true) return 'needed';
  if (blocked) return 'onHold';
  return result.hasChanges === false ? 'none' : 'needed';
}

// ── Merchant debts ───────────────────────────────────────────

/**
 * One refund behind a merchant's debt. The core answers with method / gross / fee / net /
 * refundedAtUtc; the other fields are read when present.
 */
export interface MerchantDebtLine {
  /** Payment method of the refunded booking payment. */
  method?: string | null;
  grossAmount?: number | null;
  feeAmount?: number | null;
  netAmount?: number | null;
  refundedAtUtc?: string | null;
  kind?: string | null;
  bookingNumber?: string | null;
  payoutReference?: string | null;
  amount?: number | null;
  description?: string | null;
  createdAtUtc?: string | null;
  occurredAtUtc?: string | null;
  /** BUG-4114: same meaning as on SettlementEntry. */
  isExtension?: boolean | null;
  groupBookingNumbers?: string[] | null;
  [key: string]: unknown;
}

export interface MerchantDebt {
  accountId: string;
  /** Not sent by the core yet — the accountId is shown until it is. */
  merchantName?: string | null;
  tradeName?: string | null;
  /** Owed BY the merchant (refunds clawed back after they were paid). */
  outstandingClawbackNet: number;
  /** Owed TO the merchant (not settled yet). */
  unsettledDuesNet: number;
  balance: number;
  sinceUtc: string | null;
  /** true = the clawback exceeds what's still due — claim it ("Claim"); false = it will net off ("Alert"). */
  isClaim: boolean;
  currencyCode?: string | null;
  lines: MerchantDebtLine[];
}

/** errorCodes execute (and retry) answer with when a payout is blocked by BUG-1482 rules. */
export const PAYOUT_BLOCK_CODES = {
  needsRecalculation: 'PAYOUT_NEEDS_RECALCULATION',
  refundInProgress: 'PAYOUT_REFUND_IN_PROGRESS',
  debtOutstanding: 'MERCHANT_SETTLEMENT_DEBT_OUTSTANDING',
  /** TAS-2552: the merchant's payouts are held by a platform suspension / ban. */
  sanctionHold: 'PAYOUTS_ON_HOLD_BY_SANCTION',
} as const;

export type PayoutBlockKind = 'needsRecalculation' | 'refundInProgress' | 'debtOutstanding' | 'sanctionHold';

/** Statuses on which execute / fail are accepted by the backend. */
export const ACTIONABLE_STATUSES: readonly string[] = ['Pending', 'Processing'];

/**
 * BUG-3879: statuses POST hold accepts (Pending / Processing / Failed → OnHold). release-hold is
 * accepted on OnHold only and always returns the payout to Pending. Neither depends on the
 * merchant-wide sanction hold (accountPayoutsOnHold).
 */
export const HOLDABLE_STATUSES: readonly string[] = ['Pending', 'Processing', 'Failed'];
export const RELEASABLE_STATUS = 'OnHold';
/** hold's reason is required, up to 2000 characters (HoldSettlementValidator). */
export const HOLD_REASON_MAX = 2000;
/** release-hold refused because the admin releasing it is the one who held it (four-eyes rule, BUG-1288) — HTTP 400. */
export const RELEASE_HOLD_SAME_ADMIN_CODE = 'RELEASE_HOLD_SAME_ADMIN_NOT_ALLOWED';
/**
 * BUG-4183: execute / fail / hold / release-hold / retry refused because the payout is no longer in a
 * status that action accepts (another admin acted). The message is English or Arabic depending on the
 * action and language, so only this code is reliable.
 */
export const PAYOUT_STATUS_CONFLICT_CODE = 'PAYOUT_STATUS_CONFLICT';
/** BUG-4183: execute refused because confirmedIban no longer matches the IBAN on file. */
export const PAYOUT_IBAN_MISMATCH_CODE = 'PAYOUT_IBAN_MISMATCH';

/**
 * Payouts not transferred yet — the only ones recalculation-preview covers and that can be
 * recalculated (guide §4.1 / §6.1). Processing payouts have left the bank and never need it.
 */
export const RECALCULABLE_STATUSES: readonly string[] = ['Pending', 'Failed', 'OnHold'];

/**
 * OnHold payouts are still owed to the merchant (and may need recalculating), so they belong
 * with the current ones. The list endpoint may not accept OnHold yet — that status is fetched
 * as optional and simply left out if refused.
 */
export const CURRENT_TAB_STATUSES: readonly string[] = ['Pending', 'Processing', 'OnHold'];
export const OPTIONAL_LIST_STATUSES: readonly string[] = ['OnHold'];
export const PREVIOUS_TAB_STATUSES: readonly string[] = ['Completed', 'PartiallyCompleted', 'Failed'];

/**
 * TAS-3648: "Late" means exactly what the dashboard's DELAYED_PAYOUTS insight counts
 * (GetAdminDashboardInsightsQueryHandler): Pending or Processing, created more than 48 hours ago
 * (createdAtUtc < now − 48h, so exactly 48h is not late yet). OnHold / Failed have their own
 * insight (FAILED_OR_HELD_PAYOUTS). Keep in step with the backend if its threshold changes.
 */
export const LATE_PAYOUT_STATUSES: readonly string[] = ['Pending', 'Processing'];
export const LATE_PAYOUT_AFTER_HOURS = 48;

/** True when the payout counts in the DELAYED_PAYOUTS insight. `createdAt` is the payout's createdAtUtc. */
export function isLatePayout(status: string, createdAt: Date | null, now: Date = new Date()): boolean {
  if (!createdAt || !LATE_PAYOUT_STATUSES.includes(status)) return false;
  return now.getTime() - createdAt.getTime() > LATE_PAYOUT_AFTER_HOURS * 3_600_000;
}

/**
 * BUG-4158: the row the "oldest pending request" card opens. The summary's own id wins when that
 * row is loaded; otherwise the row waiting longest (outstandingSince), so the card, the row's age
 * and the "oldest first" sort all point at the same payout. Null when nothing has a date.
 */
export function pickOldestOutstanding<T extends { id: string; outstandingSince: Date | null }>(
  rows: readonly T[], summaryId?: string | null,
): T | null {
  const id = summaryId?.trim().toLowerCase();
  const byId = id ? rows.find(r => r.id?.toLowerCase() === id) : undefined;
  if (byId) return byId;
  let oldest: T | null = null;
  for (const r of rows) {
    if (r.outstandingSince && (!oldest || r.outstandingSince.getTime() < oldest.outstandingSince!.getTime())) oldest = r;
  }
  return oldest;
}

// Receipt upload rules — the server doesn't enforce them, so the UI must.
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const RECEIPT_ALLOWED_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'application/pdf'];
