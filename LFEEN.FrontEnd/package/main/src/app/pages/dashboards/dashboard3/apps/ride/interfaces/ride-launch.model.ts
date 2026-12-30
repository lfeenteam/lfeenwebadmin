/**
 * TAS-3726 (A-023): what Ride lets the admin open and close per city without a release.
 *
 * - The city itself: ServiceZone.isActive (api/admin/ride/zones, TAS-3459) — RideZonesApi.
 * - Payment methods per city: RideLaunchFlag (Ride api/v1/admin/launch-flags, TAS-3674), relayed
 *   at api/admin/ride/launch-flags.
 * - Chat / trip sharing / SOS button: RideCityFeatureSettings (Ride api/v1/admin/city-features,
 *   TAS-3726), relayed at api/admin/ride/city-features. One platform row (no zone) and one optional
 *   row per zone; a zone's row wins over the platform row as a whole while it exists; no row at all
 *   = everything on (the state before this feature).
 *
 * Both relays sit in lfeenAdminAPI's RideZonesController: RideZones.View reads, RideZones.Manage writes.
 */

export type RideTripFeatureKey = 'chat' | 'share' | 'sos';
export type RidePaymentKey = 'cash' | 'transfer' | 'card';

export const RIDE_TRIP_FEATURES: readonly RideTripFeatureKey[] = ['chat', 'share', 'sos'];
export const RIDE_PAYMENT_METHODS: readonly RidePaymentKey[] = ['cash', 'transfer', 'card'];

export type RideTripFeatures = Record<RideTripFeatureKey, boolean>;
export type RidePayments = Record<RidePaymentKey, boolean>;

/** Ride's default when there is no row: everything on. */
export const RIDE_FEATURES_ALL_ON: RideTripFeatures = { chat: true, share: true, sos: true };
export const RIDE_PAYMENTS_ALL_ON: RidePayments = { cash: true, transfer: true, card: true };

/** Who changed a row and when, when the API sends it (shown as «آخر تغيير»; hidden otherwise). */
export interface RideLaunchStamp {
  updatedAtUtc: string | null;
  updatedBy: string | null;
}

/** One city-features row; zoneCode null = the platform row. */
export interface RideCityFeatureRow extends RideLaunchStamp {
  zoneCode: string | null;
  values: RideTripFeatures;
}

export interface RideCityFeatures {
  platform: RideCityFeatureRow | null;
  zones: RideCityFeatureRow[];
}

/**
 * One launch-flags row (Ride RideLaunchFlagDto, relay answers a bare array). Zone, category and
 * payment method are three independent scopes; null = every value of that scope. Ride decides a
 * (zone, category, method) request with the most specific matching rows; a tie goes to closed; no
 * matching row = open (TAS-3726, Alaa 30/12). isPilot is information only.
 */
export interface RideLaunchFlagRow extends RideLaunchStamp {
  flagId: string | null;
  zoneCode: string | null;
  categoryKey: string | null;
  paymentMethod: RidePaymentKey | null;
  isEnabled: boolean;
  isPilot: boolean;
}

export interface RideLaunchFlags {
  rows: RideLaunchFlagRow[];
}
