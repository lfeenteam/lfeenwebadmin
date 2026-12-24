/**
 * TAS-3734: riders' "the car or captain does not match" reports (TAS-3733), read-only for the
 * admin. GET api/admin/ride/trip-mismatch-reports (RideSupport.View), newest first. The rider shows
 * by first name only; the captain never sees a report.
 */

/** What the rider said didn't match; a report may carry several. */
export type RideMismatchItem = 'plate' | 'vehicle' | 'captain' | 'other';
export const RIDE_MISMATCH_ITEMS: readonly RideMismatchItem[] = ['plate', 'vehicle', 'captain', 'other'];

/** The trip's state when the rider reported (before the trip starts). */
export const RIDE_MISMATCH_TRIP_STATUSES = ['assigned', 'arriving', 'arrived'] as const;

export const RIDE_MISMATCH_RULES = {
  pageSize: 20,
  /** The longest period the API accepts (from → to, inclusive). */
  maxRangeDays: 366,
  /** The automatic suspension: this many different riders within windowDays. */
  suspendRiders: 3,
  windowDays: 30,
} as const;

/** The marker the automatic suspension leaves in the captain's decisions (reviewedBy). */
export const RIDE_MISMATCH_SYSTEM_REVIEWER = 'system:mismatch-reports';

export interface RideMismatchReport {
  reportId: string;
  tripId: string;
  driverId: string | null;
  driverName: string | null;
  plateNumber: string | null;
  riderFirstName: string | null;
  /** Known items only, in the API's order. */
  items: RideMismatchItem[];
  note: string | null;
  /** assigned / arriving / arrived, or another value as the API sent it; null when missing. */
  tripStatusAtReport: string | null;
  reportedAtUtc: string | null;
  /** This report is the one that suspended the captain automatically. */
  suspendedDriver: boolean;
}

export interface RideMismatchPage {
  items: RideMismatchReport[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
}

export interface RideMismatchQuery {
  /** yyyy-MM-dd, Riyadh day; null = no bound. */
  from: string | null;
  to: string | null;
  driverId: string | null;
  suspendedOnly: boolean;
  pageNumber: number;
  pageSize: number;
}

/** The captain's summary on the captain's page (the last 30 days). */
export interface RideDriverMismatchSummary {
  reportsLast30Days: number;
  distinctRidersLast30Days: number;
}
