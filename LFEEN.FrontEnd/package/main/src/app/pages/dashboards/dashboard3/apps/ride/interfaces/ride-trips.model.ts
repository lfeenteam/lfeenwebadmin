/**
 * TAS-3596: Lfeen Ride trips for the admin (api/admin/ride/trips, relayed by the admin API).
 * Shapes follow the backend guide «رحلات لفين رايد وأسعارها — دليل لوحة الأدمن». Conditions in
 * the page rely on statusKey only; statusText is display text from the server.
 */

/** Every trip status the relay sends, in the trip's natural order. */
export const RIDE_TRIP_STATUSES = [
  'requested', 'searching', 'assigned', 'arriving', 'arrived', 'in_progress',
  'completed', 'no_captain', 'expired', 'cancelled', 'no_show', 'emergency_ended',
] as const;

export type RideTripStatusKey = (typeof RIDE_TRIP_STATUSES)[number];

/** Trips still running (the `live` group). */
export const RIDE_TRIP_LIVE_STATUSES: readonly string[] = ['requested', 'searching', 'assigned', 'arriving', 'arrived', 'in_progress'];

/**
 * BUG-4662: statuses where the trip ended without completing. Uncharged, such a trip will never
 * be charged, so the money card says so and hides the fare breakdown (nothing is owed).
 */
export const RIDE_TRIP_UNCOMPLETED_END_STATUSES: readonly string[] = ['no_captain', 'expired', 'cancelled', 'no_show', 'emergency_ended'];

/** Statuses an emergency end is allowed from (a captain is attached). */
export const RIDE_TRIP_EMERGENCY_STATUSES: readonly string[] = ['assigned', 'arriving', 'arrived', 'in_progress'];

/** The list's tabs; a single status can also be picked from the status menu. */
export type RideTripsGroup = 'all' | 'live' | 'ended';
export type RideTripsFilter = RideTripsGroup | RideTripStatusKey;

export const RIDE_TRIPS_RULES = {
  pageSize: 20,
  pageSizes: [20, 50, 100] as const,
  pageSizeMax: 100,
  searchMax: 100,
  rangeMaxDays: 366,
  reasonMax: 500,
};

export interface RideTripsQuery {
  status: RideTripsFilter;
  /** Riyadh days, yyyy-MM-dd, both included; '' = no bound. */
  from: string;
  to: string;
  search: string;
  pageNumber: number;
  pageSize: number;
}

export interface RideTripPerson {
  userId: string | null;
  driverId: string | null;
  name: string;
}

export interface RideTripListItem {
  tripId: string;
  statusKey: string;
  statusText: string | null;
  isLive: boolean;
  createdAtUtc: string | null;
  statusChangedAtUtc: string | null;
  rider: RideTripPerson | null;
  driver: RideTripPerson | null;
  plateNumber: string | null;
  categoryKey: string | null;
  fareHalalas: number | null;
  paymentMethod: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  /** rider | driver | system | admin */
  endedBy: string | null;
  endReason: string | null;
}

/** Trips running now across the platform; filters don't change it. */
export interface RideTripsLive {
  total: number;
  requested: number;
  searching: number;
  assigned: number;
  arriving: number;
  arrived: number;
  inProgress: number;
}

export interface RideTripsPage {
  items: RideTripListItem[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  live: RideTripsLive | null;
}

export interface RideTripEvent {
  from: string | null;
  to: string;
  /** rider | driver | system | admin */
  actor: string | null;
  occurredAtUtc: string | null;
  reason: string | null;
}

export interface RideTripOffer {
  offerId: string;
  driver: RideTripPerson | null;
  waveNumber: number | null;
  sentAtUtc: string | null;
  expiresAtUtc: string | null;
  closedAtUtc: string | null;
  /** pending | accepted | declined | expired | withdrawn */
  status: string;
  toPickupMeters: number | null;
  toPickupSeconds: number | null;
}

export interface RideTripRating {
  stars: number;
  tags: string[];
  comment: string | null;
  ratedAtUtc: string | null;
  skippedAtUtc: string | null;
  /**
   * TAS-3679: set when the rating doesn't count in the captain's average, with the reason
   * (harsh_rater | support_case | dispute); null when it counts.
   */
  exclusionKey: string | null;
  excludedAtUtc: string | null;
}

export interface RideTripVehicle {
  make: string | null;
  model: string | null;
  color: string | null;
  year: number | null;
  plateNumber: string | null;
}

export interface RideTripLocation {
  latitude: number;
  longitude: number;
  atUtc: string | null;
  /** The captain's direction in degrees (0 = north, clockwise), when the relay sends it. */
  heading?: number | null;
}

/** The trip's pickup or drop-off: its point and address. */
export interface RideTripPoint {
  latitude: number;
  longitude: number;
  address: string | null;
}

/** The trip's money, as the relay sends it (`money`); halalas. */
export interface RideTripMoney {
  fareHalalas: number | null;
  fareExcludingVatHalalas: number | null;
  vatHalalas: number | null;
  commissionHalalas: number | null;
  driverNetHalalas: number | null;
  /** TAS-3687: the commission rule fixed on the trip when it was requested (null = none matched). */
  commissionRuleId: string | null;
  /** platform | zone | category | zone_category. */
  commissionRuleScopeKey: string | null;
  commissionRuleVersion: number | null;
  /** Whether the fare was charged yet (false = the trip didn't complete, so no commission yet). */
  charged: boolean;
}

/** The trip snapshot the apps see (viewer = admin), read defensively: only what the page shows. */
export interface RideTripSnapshot {
  tripId: string;
  statusKey: string;
  statusText: string | null;
  createdAtUtc: string | null;
  statusChangedAtUtc: string | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  /** The points on the map (null when the snapshot has no coordinates). */
  pickup: RideTripPoint | null;
  dropoff: RideTripPoint | null;
  categoryKey: string | null;
  categoryName: string | null;
  fareHalalas: number | null;
  paymentMethod: string | null;
  vehicle: RideTripVehicle | null;
  driverLocation: RideTripLocation | null;
  etaSeconds: number | null;
}

export interface RideTripDetail {
  trip: RideTripSnapshot;
  rider: RideTripPerson | null;
  driver: RideTripPerson | null;
  endReason: string | null;
  endedBy: string | null;
  canEndForEmergency: boolean;
  events: RideTripEvent[];
  offers: RideTripOffer[];
  rating: RideTripRating | null;
  money: RideTripMoney | null;
}
