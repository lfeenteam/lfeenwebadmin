import { RideTripDetail } from './ride-trips.model';

/**
 * TAS-3679: a captain's dispute of one trip's rating, reviewed by support (relay
 * api/admin/ride/rating-disputes, TAS-3676). A tab of the lost items & complaints page, with its
 * permissions: list and details = RideSupport.View; accept / refuse = RideSupport.Manage.
 *
 * The captain never sees the stars; the admin does (ratingStars, trip.rating) to judge the dispute.
 * Accepting keeps the rating stored but leaves it out of the captain's average.
 */

/** open = waiting for support · accepted = the rating no longer counts · refused = unchanged. */
export type RideRatingDisputeStatus = 'open' | 'accepted' | 'refused';

/** The list's `status` filter. decided = accepted + refused. The relay's default is open. */
export type RideRatingDisputeFilter = 'open' | 'accepted' | 'refused' | 'decided' | 'all';
export const RIDE_RATING_DISPUTE_FILTERS: readonly RideRatingDisputeFilter[] = ['open', 'accepted', 'refused', 'decided', 'all'];
export const RIDE_RATING_DISPUTE_DEFAULT_FILTER: RideRatingDisputeFilter = 'open';

/** The reasons the captain picks from (the app's list). */
export const RIDE_RATING_DISPUTE_REASONS: readonly string[] = ['rider_behavior', 'outside_my_control', 'app_issue', 'other'];

/**
 * Why a rating doesn't count in the captain's average: harsh_rater (a rider whose recent ratings
 * average 2 stars or less), support_case (the captain's complaint on the rider closed with
 * action_taken), dispute (an accepted dispute).
 */
export const RIDE_RATING_EXCLUSIONS: readonly string[] = ['harsh_rater', 'support_case', 'dispute'];

export const RIDE_RATING_DISPUTE_RULES = {
  /** The decision note is required, up to 1000 characters, and never reaches the captain. */
  noteMax: 1000,
  pageSize: 20,
} as const;

export type RideRatingDecision = 'accept' | 'refuse';

export interface RideRatingDispute {
  disputeId: string;
  tripId: string;
  driverUserId: string | null;
  driverName: string;
  reasonKey: string | null;
  reasonText: string | null;
  /** The captain's note (required with `other`). */
  note: string | null;
  statusKey: RideRatingDisputeStatus;
  statusText: string | null;
  openedAtUtc: string | null;
  decidedAtUtc: string | null;
  decidedBy: string | null;
  /** The rider's real stars (1–5); null when the trip wasn't rated. */
  ratingStars: number | null;
  /** Set when the rating already doesn't count, with the reason (RIDE_RATING_EXCLUSIONS). */
  ratingExclusionKey: string | null;
  /**
   * TAS-3904 (BUG-4889): the first moment refusing is allowed (UTC) = the trip's end + 7 days, the
   * rider's rating window. null from a relay that doesn't send it yet.
   */
  refusableFromUtc: string | null;
  /** TAS-3904: open, and the rider hasn't rated yet and still can: no decision is possible now. */
  awaitingRating: boolean;
}

/** Counted over every dispute, whatever the filter. */
export interface RideRatingDisputeCounts {
  open: number;
  oldestOpenAtUtc: string | null;
}

export interface RideRatingDisputePage {
  items: RideRatingDispute[];
  counts: RideRatingDisputeCounts;
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface RideRatingDisputeDetail {
  dispute: RideRatingDispute;
  /** Support's internal note once decided (never sent to the app). */
  decisionNote: string | null;
  /**
   * TAS-3904: accepting or refusing is possible now (canAccept || canRefuse). An open dispute may
   * have it false while the rider can still rate; whether it is open is `dispute.statusKey`.
   */
  canDecide: boolean;
  /** false when the trip has no rating (nothing to leave out). */
  canAccept: boolean;
  /**
   * TAS-3904: false before `refusableFromUtc`. A relay that doesn't send it yet (before Ride's
   * deploy) is read as `canDecide`, the old behavior.
   */
  canRefuse: boolean;
  /** The trip as the trips page reads it, with the full rating; null when the relay sends none. */
  trip: RideTripDetail | null;
}
