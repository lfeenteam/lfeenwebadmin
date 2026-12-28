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
 * How the launch-flags rows were written, so a save sends the same shape back:
 * - fields: one boolean field per method (cashEnabled, allowCard, …);
 * - list: an array of allowed method names on the row (allowedPaymentMethods: ['Cash', …]);
 * - flags: one row per (zone, flag key) with an enabled boolean.
 */
export type RideLaunchFlagsShape =
  | { kind: 'fields'; fields: Partial<Record<RidePaymentKey, string>> }
  | { kind: 'list'; field: string; names: Partial<Record<RidePaymentKey, string>> }
  | { kind: 'flags'; keyField: string; enabledField: string; keys: Partial<Record<RidePaymentKey, string>> };

/** One city's payment methods (zoneCode null = a platform-wide row, when Ride sends one). */
export interface RideZonePaymentRow extends RideLaunchStamp {
  zoneCode: string | null;
  values: RidePayments;
}

export interface RideLaunchFlags {
  platform: RideZonePaymentRow | null;
  rows: RideZonePaymentRow[];
  /** The methods the API names, so they can be read and saved; a method it never names isn't shown. */
  methods: RidePaymentKey[];
  shape: RideLaunchFlagsShape;
  /** false = Lfeen Payments isn't set up (cards can't be offered); null = the API doesn't say. */
  cardAvailable: boolean | null;
}
