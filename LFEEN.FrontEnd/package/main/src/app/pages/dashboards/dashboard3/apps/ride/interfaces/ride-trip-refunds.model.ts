import { RideTripDetail } from './ride-trips.model';

/**
 * TAS-4090: a rider's request to get back part of what a trip cost (relay
 * api/admin/ride/trip-refunds → Ride's api/v1/admin/trip-refunds, TAS-4058). A tab of the support
 * page with its own permissions: list and details = RideSupport.View; take / approve / confirm /
 * reject / send-as-points = RideRefunds.Approve. The relay sends X-Admin-Name itself (the signed-in
 * admin), which is how Ride tells the second approver apart.
 *
 * Every amount is in halalas (100 = 1 SAR).
 */

/**
 * requested = nobody took it · in_review = taken by an admin · awaiting_approval = approved above
 * the support limit, waiting for another admin · approved = approved, being sent (or not sent:
 * `failureCode`) · failed = approved and not sent · refunded = sent · rejected · withdrawn by the rider.
 */
export type RideTripRefundStatus =
  | 'requested' | 'in_review' | 'awaiting_approval' | 'approved' | 'failed' | 'refunded' | 'rejected' | 'withdrawn';

/**
 * The list's `status` filter. The relay's own default is active (requested + in_review); the tab
 * always sends it, and opens on "All" (the first tab, like the cases tab).
 */
export type RideTripRefundFilter =
  | 'active' | 'awaiting_approval' | 'failed' | 'approved' | 'refunded' | 'rejected' | 'withdrawn' | 'all';
export const RIDE_TRIP_REFUND_FILTERS: readonly RideTripRefundFilter[] = [
  'all', 'active', 'awaiting_approval', 'failed', 'approved', 'refunded', 'rejected', 'withdrawn',
];
export const RIDE_TRIP_REFUND_DEFAULT_FILTER: RideTripRefundFilter = 'all';

/** The reasons support may reject with (the rider sees the reason, never the note). */
export const RIDE_TRIP_REFUND_REJECTIONS: readonly string[] = ['amount_correct', 'not_enough_information', 'already_settled', 'other'];

/** card = back to the card the rider paid with · points = points in the rider's wallet. */
export type RideTripRefundMethod = 'card' | 'points';

export const RIDE_TRIP_REFUND_RULES = {
  pageSize: 20,
  /** The note is internal (never reaches the rider or the captain). */
  noteMax: 1000,
  /** The guide's search: the number the rider reads (RF-…), at least 4 characters. */
  numberMin: 4,
} as const;

/** The permission for every decision (take included); viewing needs RideSupport.View. */
export const RIDE_TRIP_REFUND_APPROVE_PERMISSION = 'RideRefunds.Approve';

export interface RideTripRefund {
  refundId: string;
  /** The number the rider reads, e.g. RF-9FC794B6. */
  number: string;
  tripId: string;
  riderUserId: string | null;
  riderName: string;
  driverUserId: string | null;
  driverName: string;
  statusKey: RideTripRefundStatus;
  reasonKey: string | null;
  /** The rider's words, as written. */
  reasonText: string | null;
  /** Support's note, or null. */
  note: string | null;
  requestedHalalas: number;
  approvedHalalas: number | null;
  captainHalalas: number | null;
  methodKey: RideTripRefundMethod | null;
  points: number | null;
  /** With approved / failed: why it wasn't sent (the card refused it, or no_wallet = account deleted). */
  failureCode: string | null;
  requestedAtUtc: string | null;
  takenBy: string | null;
  takenAtUtc: string | null;
  decidedBy: string | null;
  decidedAtUtc: string | null;
  confirmedBy: string | null;
  rejectionKey: string | null;
  completedAtUtc: string | null;
  /** What actually came off the captain's ledger (may be less than captainHalalas). */
  captainDeductionHalalas: number | null;
}

/** Counted over every waiting refund, whatever the filter (the tabs' badges and the cards). */
export interface RideTripRefundCounts {
  requested: number;
  inReview: number;
  awaitingApproval: number;
  failed: number;
  oldestRequestedAtUtc: string | null;
}

export interface RideTripRefundPage {
  items: RideTripRefund[];
  counts: RideTripRefundCounts;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface RideTripRefundRejection {
  key: string;
  label: string | null;
}

export interface RideTripRefundDetail {
  refund: RideTripRefund;
  decisionNote: string | null;
  /** What the rider actually paid. */
  paidHalalas: number;
  /** The most that can go back: min(requested, paid). */
  refundableHalalas: number;
  wouldReturnBy: RideTripRefundMethod | null;
  /** Above it another admin must confirm. */
  supportLimitHalalas: number;
  /** The most the captain may carry in this refund. */
  captainMaxHalalas: number;
  canTake: boolean;
  canDecide: boolean;
  canConfirm: boolean;
  canReject: boolean;
  canSendAsPoints: boolean;
  /** The ready reasons for the reject dropdown (the relay's labels, else the translation). */
  rejections: RideTripRefundRejection[];
  /** The trip as the trips page reads it; null when the relay sends none. */
  trip: RideTripDetail | null;
}

/** POST …/approve. Every field optional: no amount = all requested, no captain share = Lfeen carries it all. */
export interface RideTripRefundApproveBody {
  amountHalalas?: number | null;
  captainHalalas?: number | null;
  note?: string | null;
}

/** POST …/reject. */
export interface RideTripRefundRejectBody {
  rejectionKey: string;
  note?: string | null;
}

export type RideTripRefundAction = 'take' | 'confirm' | 'send-as-points';
