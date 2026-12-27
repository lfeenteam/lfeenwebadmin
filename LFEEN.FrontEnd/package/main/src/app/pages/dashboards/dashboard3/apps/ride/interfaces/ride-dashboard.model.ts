/** GET api/admin/ride/dashboard?period=today|week|month (TAS-3677; permission RideTrips.View). */
export type RideDashboardPeriod = 'today' | 'week' | 'month';

export type RideKpiKey = 'lfeen_commission' | 'completed_trips' | 'online_captains' | 'cancellation_rate';

export interface RideKpi {
  key: RideKpiKey | string;
  /** `unsupported` = not available yet (show "not available yet", never 0). */
  availability: 'ok' | 'unsupported' | string;
  /**
   * With availability `ok`, null = nothing to measure in the period (e.g. cancellation rate with no trips): show "—".
   * `lfeen_commission` is in halalas (100 = 1 SAR, TAS-3724): divide by 100 before showing riyals (BUG-4696).
   */
  value: number | null;
  /** null = no comparison (e.g. online captains, or an empty previous period). */
  change: number | null;
  changeUnit: 'percent' | 'points' | null;
  comparedWith: string | null;
}

export interface RideAttentionItem {
  key: 'sos_active' | 'driver_reviews_waiting' | string;
  severity: 'critical' | 'warning' | string;
  count: number;
  /** `safety` opens the SOS center (tripId = the oldest alert's trip); `driver_reviews` the approval requests. */
  action: 'safety' | 'driver_reviews' | string;
  tripId: string | null;
  oldestAtUtc: string | null;
}

export interface RideDashboardCounts {
  pendingDriverReviews: number;
  activeSos: number;
  openSupportCases: number;
  openRatingDisputes: number;
}

export interface RideTripPerson {
  userId: string;
  driverId: string | null;
  name: string | null;
}

/** Same item as the trips list (api/admin/ride/trips). */
export interface RideTripListItem {
  tripId: string;
  /** requested, searching, assigned, arriving, arrived, in_progress, completed, no_captain, expired, cancelled, no_show, emergency_ended */
  statusKey: string;
  /** Translated by the server. */
  statusText: string;
  isLive: boolean;
  createdAtUtc: string;
  statusChangedAtUtc: string;
  rider: RideTripPerson;
  driver: RideTripPerson | null;
  plateNumber: string | null;
  categoryKey: string;
  fareHalalas: number;
  fare: number;
  paymentMethod: string;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  endedBy: string | null;
  endReason: string | null;
}

export interface RideDashboard {
  period: RideDashboardPeriod;
  fromUtc: string;
  toUtc: string;
  kpis: RideKpi[];
  attention: RideAttentionItem[];
  counts: RideDashboardCounts;
  recentTrips: RideTripListItem[];
  generatedAtUtc: string;
}
