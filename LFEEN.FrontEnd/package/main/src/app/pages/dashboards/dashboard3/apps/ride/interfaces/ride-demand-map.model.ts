/**
 * TAS-4211: Lfeen Ride's demand map, read from the relay api/admin/ride/demand-map (RideTrips.View),
 * which passes Ride's answer (TAS-4204) through unchanged. Counts only, per square of the city
 * (cellSizeMeters a side, 800 m at least): no rider point and no trip number ever reach the page.
 */

/** Ride's demand level for a square: riders against the captains in and around it. */
export type RideDemandLevel = 'normal' | 'medium' | 'high';

/** The windows the page offers (Ride accepts 5 to 120 minutes; 15 is its default). */
export const RIDE_DEMAND_MINUTES = [15, 30, 60] as const;
export type RideDemandMinutes = (typeof RIDE_DEMAND_MINUTES)[number];
export const RIDE_DEMAND_DEFAULT_MINUTES: RideDemandMinutes = 15;

/** Ride recomputes the counts once a minute; asking sooner returns the same answer. */
export const RIDE_DEMAND_REFRESH_MS = 60_000;

/** Ride's smallest square, used when an answer leaves cellSizeMeters out. */
export const RIDE_DEMAND_CELL_METERS = 800;

export interface RideDemandQuery {
  /** An active zone's code; null = every active zone. */
  zone: string | null;
  /** A vehicle category's key; null = every category (the counts are added up). */
  category: string | null;
  minutes: number;
}

export interface RideDemandSummary {
  requests: number;
  riders: number;
  noCaptain: number;
  /** null = captains' locations aren't available now. */
  onlineDrivers: number | null;
}

/** One square of the city: its centre and its counts for the window. */
export interface RideDemandCell {
  lat: number;
  lng: number;
  /** null = captains' locations aren't available now (shown as "unavailable", never as zero). */
  level: RideDemandLevel | null;
  /** Every request, a rider's repeats included. */
  requests: number;
  /** Distinct riders: what the level is computed on. */
  riders: number;
  /** Requests that ended without a captain. */
  noCaptain: number;
  /** Free captains inside the square; null = unavailable. */
  onlineDrivers: number | null;
  /** Captains in the square and the ones around it (what the level is computed on); null = unavailable. */
  nearbyDrivers: number | null;
}

export interface RideDemandMap {
  generatedAtUtc: string | null;
  cellSizeMeters: number;
  minutes: number;
  zoneCode: string | null;
  categoryKey: string | null;
  summary: RideDemandSummary;
  cells: RideDemandCell[];
}
