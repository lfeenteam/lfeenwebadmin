// Shared by properties and units: both expose the same ban/unban endpoints and response shape.
export type ListingKind = 'property' | 'unit';
export type BanDialogMode = 'ban' | 'editReason' | 'unban';

export interface BanRequest {
  // 1..1000 chars, not whitespace-only.
  reason: string;
}

export interface ListingBanResult {
  id: number;
  // 'Banned' after ban/update, 'UnderReview' after unban.
  status: string;
  banReason: string | null;
  // UTC without the trailing Z — use parseApiUtc before displaying.
  bannedAt: string | null;
  // Always null for units.
  affectedUnitsCount: number | null;
  cancelledBookingsCount: number;
}

export const BAN_REASON_MAX_LENGTH = 1000;

export type BanAction = 'Ban' | 'UpdateReason' | 'Unban';

export interface BanHistoryItem {
  action: BanAction;
  // null for Unban.
  reason: string | null;
  adminId: string | null;
  adminName: string | null;
  // Unit history only: set when the action came from the parent property's ban.
  triggeredByPropertyId: number | null;
  createdAt: string;
}

// Unlike the list endpoints there's no totalPages/nextpage — derive it from totalCount.
export interface BanHistoryResponse {
  items: BanHistoryItem[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
}

// ── Ban refunds (/api/listing-ban-refunds) ─────────────────────────────────

export type RefundStatus = 'Pending' | 'Succeeded' | 'ManualReview' | 'Resolved';

export type RefundFailureReasonCode = 'GATEWAY_ERROR' | 'REQUIRES_MANUAL_REVIEW' | 'MAX_ATTEMPTS_REACHED' | 'UNKNOWN';

export interface ListingBanRefund {
  id: number;
  bookingId: string;
  bookingNumber: string | null;
  propertyId: number | null;
  unitId: number | null;
  // Display names, localized by Accept-Language. Null when the building/unit was deleted — fall back to the ids.
  propertyName?: string | null;
  unitNumber?: string | null;
  guestName: string | null;
  // What's still owed out of what was actually paid — not the booking total.
  // 0 on legacy rows for unpaid bookings (no longer created); those are "nothing to refund", not "refunded".
  amount: number;
  currencyCode: string | null;
  attempts: number;
  // Raw gateway message; shown under "Technical details" so the admin can decide between retry and manual handling.
  lastError: string | null;
  // Stable code for the last failure — map on this, not on the text.
  failureReasonCode: RefundFailureReasonCode | string | null;
  // The same failure, localized by the backend (Accept-Language) — safe to show inline.
  failureReason: string | null;
  status: RefundStatus;
  createdAt: string;
  lastAttemptAt: string | null;
  // Only set while Pending and waiting for a retry.
  nextAttemptAt: string | null;
  resolvedAt: string | null;
  resolvedByAdminId: string | null;
  resolvedByAdminName: string | null;
  resolutionNote: string | null;
  // BUG-1481: how a Resolved refund was closed. Absent on rows from before the change.
  resolvedWithoutRefund?: boolean;
  /** Comes back as the enum name, not the number sent in the request. */
  noRefundReasonCategory?: NoRefundReasonName | string | null;
  noRefundAttachmentUrl?: string | null;
  // TAS-2552: what cancelled the booking. Absent on rows from before the change = ListingBan.
  source?: RefundSource | null;
  /** Set when source is MerchantSanction / ClientSanction. */
  sanctionId?: number | null;
  accountId?: string | null;
  /** The merchant account's name in the request language. */
  accountName?: string | null;
}

/** TAS-2552: a listing ban (property / unit), or a platform action on a merchant or a client. */
export type RefundSource = 'ListingBan' | 'MerchantSanction' | 'ClientSanction';
export const REFUND_SOURCES: readonly RefundSource[] = ['ListingBan', 'MerchantSanction', 'ClientSanction'];

export interface RefundListFilters {
  status?: RefundStatus | null;
  source?: RefundSource | null;
  accountId?: string | null;
  sanctionId?: number | null;
}

// ── Mark resolved (BUG-1481) ───────────────────────────────────────────────

/** 1 Rebooked · 2 WalletCredit · 3 GuestWaived · 4 Other — what the request takes. */
export type NoRefundReasonCategory = 1 | 2 | 3 | 4;
export type NoRefundReasonName = 'Rebooked' | 'WalletCredit' | 'GuestWaived' | 'Other';

export const NO_REFUND_WALLET_CREDIT: NoRefundReasonCategory = 2;

export const NO_REFUND_REASON_OPTIONS: { value: NoRefundReasonCategory; name: NoRefundReasonName; labelKey: string }[] = [
  { value: 1, name: 'Rebooked',     labelKey: 'd3.banRefunds.resolveDialog.reasons.rebooked'     },
  { value: 2, name: 'WalletCredit', labelKey: 'd3.banRefunds.resolveDialog.reasons.walletCredit' },
  { value: 3, name: 'GuestWaived',  labelKey: 'd3.banRefunds.resolveDialog.reasons.guestWaived'  },
  { value: 4, name: 'Other',        labelKey: 'd3.banRefunds.resolveDialog.reasons.other'        },
];

/** The backend refuses a shorter justification when nothing was refunded. */
export const NO_REFUND_NOTE_MIN_LENGTH = 20;

/**
 * Path A (a refund already made through the gateway dashboard): refundedAmount > 0.
 * Path B (resolvedWithoutRefund): category + note ≥ 20 chars; refundedAmount only for WalletCredit.
 */
export interface MarkBanRefundResolvedRequest {
  note?: string | null;
  refundedAmount?: number | null;
  gatewayReference?: string | null;
  resolvedWithoutRefund: boolean;
  noRefundReasonCategory?: NoRefundReasonCategory | null;
  attachmentUrl?: string | null;
}

export interface RefundListResponse {
  items: ListingBanRefund[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
}

export const REFUND_NOTE_MAX_LENGTH = 1000;

/** GatewayReference on mark-resolved — the server rejects anything above 100 characters (BUG-5258). */
export const REFUND_GATEWAY_REFERENCE_MAX_LENGTH = 100;

// Review statuses a listing can be banned from; anything else returns CANNOT_BAN_IN_CURRENT_STATUS.
export const BANNABLE_STATUSES = ['Approved', 'HasPendingChanges', 'UnderReview'] as const;
