/**
 * Lfeen Ride service zones and vehicle categories (TAS-3541), relayed by the admin API from
 * Ride (TAS-3459): api/admin/ride/zones, api/admin/ride/zones/status, api/admin/ride/vehicle-categories.
 * Success = the data itself (no envelope); errors = { success:false, message, errorCode, data:null }.
 * Nothing is ever deleted: stopping a zone or a category = isActive false.
 */

/** GET api/admin/ride/zones/status */
export interface RideZonesStatus {
  enabled: boolean;
}

/** A service zone: a circle (centre + radius in metres). Ride only takes trips that start inside an active one. */
export interface RideZone {
  /** Fixed: written once on create, taken from the URL on update. */
  code: string;
  nameAr: string;
  nameEn: string;
  centerLatitude: number;
  centerLongitude: number;
  radiusMeters: number;
  isActive: boolean;
  updatedAtUtc: string;
}

/** POST api/admin/ride/zones */
export interface RideZoneCreate {
  code: string;
  nameAr: string;
  nameEn: string;
  centerLatitude: number;
  centerLongitude: number;
  radiusMeters: number;
  isActive?: boolean;
}

/** PUT api/admin/ride/zones/{code}: a field left out (or null) keeps its value. */
export type RideZoneUpdate = Partial<Omit<RideZoneCreate, 'code'>>;

/** A vehicle category, the same in every zone; riders see the active ones by sortOrder, then key. */
export interface RideVehicleCategory {
  /** Fixed: written once on create, taken from the URL on update. */
  key: string;
  nameAr: string;
  nameEn: string;
  seats: number;
  sortOrder: number;
  isActive: boolean;
  updatedAtUtc: string;
}

/** POST api/admin/ride/vehicle-categories */
export interface RideVehicleCategoryCreate {
  key: string;
  nameAr: string;
  nameEn: string;
  seats: number;
  sortOrder: number;
  isActive?: boolean;
}

/** PUT api/admin/ride/vehicle-categories/{key}: a field left out (or null) keeps its value. */
export type RideVehicleCategoryUpdate = Partial<Omit<RideVehicleCategoryCreate, 'key'>>;

/** The error codes the guide lists; anything else is shown as a general error. */
export type RideZonesErrorCode =
  | 'RIDE_ADMIN_NOT_CONFIGURED'
  | 'ZONE_CODE_INVALID'
  | 'ZONE_CODE_TAKEN'
  | 'ZONE_NAME_REQUIRED'
  | 'ZONE_POINT_INVALID'
  | 'ZONE_RADIUS_INVALID'
  | 'ZONE_NOT_FOUND'
  | 'CATEGORY_KEY_INVALID'
  | 'CATEGORY_KEY_TAKEN'
  | 'CATEGORY_NAME_REQUIRED'
  | 'CATEGORY_SEATS_INVALID'
  | 'CATEGORY_SORT_ORDER_INVALID'
  | 'CATEGORY_NOT_FOUND';

/** The rules both the form and the local data source check (same as Ride's). */
export const RIDE_ZONE_RULES = {
  /** A lowercase English letter, then 1–29 lowercase letters, digits or "_". */
  codePattern: /^[a-z][a-z0-9_]{1,29}$/,
  nameMax: 100,
  /** Names may not contain < or >. */
  nameForbidden: /[<>]/,
  radiusMinMeters: 500,
  radiusMaxMeters: 200_000,
  seatsMin: 1,
  seatsMax: 14,
  sortOrderMin: 0,
  sortOrderMax: 1000,
} as const;
