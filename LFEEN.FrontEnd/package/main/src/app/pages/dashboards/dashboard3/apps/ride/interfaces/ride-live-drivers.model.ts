/**
 * TAS-3542: the live captains map (sidebar key ride-live-drivers, relay api/admin/ride/drivers/live).
 * Read only: captains working now (online or busy), their last location from the location store,
 * their zone, car and category, and a summary over every working captain whatever the filters.
 */

/** The relay's `status` filter. */
export const RIDE_LIVE_FILTERS = ['all', 'online', 'busy', 'stale'] as const;
export type RideLiveFilter = (typeof RIDE_LIVE_FILTERS)[number];

/** `zone=none`: outside every zone or no location. */
export const RIDE_LIVE_NO_ZONE = 'none';

export const RIDE_LIVE_RULES = {
  /** The page re-reads itself this often while visible (the guide: 15 s; stale is 30 s). */
  refreshMs: 15_000,
  /** One page holds every captain the map draws (the relay's maximum). */
  pageSize: 200,
  /** Used when the relay doesn't send staleAfterSeconds. */
  staleAfterSeconds: 30,
  searchMax: 100,
} as const;

export type RideLiveAvailability = 'online' | 'busy';

export interface RideLiveZoneCount {
  code: string;
  nameAr: string | null;
  nameEn: string | null;
  online: number;
  busy: number;
}

export interface RideLiveSummary {
  total: number;
  online: number;
  busy: number;
  /** Inside online + busy, not on top of them. */
  stale: number;
  noLocation: number;
  outsideZones: number;
  zones: RideLiveZoneCount[];
}

export interface RideLiveDriver {
  driverId: string;
  userId: string | null;
  nameAr: string | null;
  nameEn: string | null;
  availability: RideLiveAvailability;
  availabilityChangedAtUtc: string | null;
  latitude: number | null;
  longitude: number | null;
  headingDegrees: number | null;
  speedKmh: number | null;
  accuracyMeters: number | null;
  locationRecordedAtUtc: string | null;
  heardAtUtc: string | null;
  heardSecondsAgo: number | null;
  isStale: boolean;
  zoneCode: string | null;
  zoneNameAr: string | null;
  zoneNameEn: string | null;
  plateNumber: string | null;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleColor: string | null;
  categoryKey: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  currentTripId: string | null;
}

export interface RideLivePage {
  summary: RideLiveSummary;
  items: RideLiveDriver[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  /** The counts cover the first 20,000 captains only. */
  isCapped: boolean;
  /** false: the location store didn't answer; captains come without locations. */
  locationsAvailable: boolean;
  staleAfterSeconds: number;
  generatedAtUtc: string | null;
}

export interface RideLiveQuery {
  status: RideLiveFilter;
  /** A zone code, `none`, or null for every zone. */
  zone: string | null;
  search: string;
  pageNumber: number;
  pageSize: number;
}
