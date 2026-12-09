// GET /api/admin/search-demand (TAS-2854) — see SEARCH_DEMAND_ADMIN_AR.md on the task.

/** The counts every level of the report shares (totals, a city, a district). */
export interface SearchDemandStats {
  /** First-page searches; re-sorting the same search isn't counted again. */
  searches: number;
  /** Searches that returned nothing after the guest's filters and availability. */
  zeroResultSearches: number;
  /** Searches in an area with no Lfeen unit at all — work for sales. */
  noUnitsInAreaSearches: number;
  /** zeroResultSearches / searches, from 0 to 1. */
  zeroResultShare: number;
  averageResults: number;
}

export interface SearchDemandCheckInDate {
  /** yyyy-MM-dd */
  date: string;
  searches: number;
}

export interface SearchDemandPlace {
  placeName: string;
  searches: number;
  zeroResultSearches: number;
}

export interface SearchDemandDistrict extends SearchDemandStats {
  district: string;
}

export interface SearchDemandCity extends SearchDemandStats {
  /** null = searches outside every Lfeen city (sent as cityId=0 in the query). */
  cityId: number | null;
  cityNameAr: string;
  cityNameEn: string;
  /** Top 5. */
  topCheckInDates: SearchDemandCheckInDate[];
  /** Top 5 places guests typed or picked — the key part of the "outside" row. */
  topPlaces: SearchDemandPlace[];
  /** Only searches filtered to exactly one district. */
  districts: SearchDemandDistrict[];
}

export interface SearchDemandReport {
  /** yyyy-MM-dd, Saudi time, both days included. */
  from: string;
  to: string;
  cityId: number | null;
  totals: SearchDemandStats;
  /** Most zero-result searches first, then most searches — shown as sent. */
  cities: SearchDemandCity[];
}

export const SEARCH_DEMAND_PERIOD_INVALID = 'SEARCH_DEMAND_PERIOD_INVALID';
/** Longest period the API accepts, both ends included. */
export const SEARCH_DEMAND_MAX_DAYS = 366;

/** Zero-result searches where units exist but were booked or filtered out — work for merchants. */
export function availabilityGap(stats: SearchDemandStats): number {
  return Math.max(0, (stats.zeroResultSearches ?? 0) - (stats.noUnitsInAreaSearches ?? 0));
}

export function isOutsideCities(city: SearchDemandCity): boolean {
  return city.cityId === null || city.cityId === undefined || city.cityId === 0;
}

// ── Plain "yyyy-MM-dd" days in Saudi time (fixed +03:00, no DST) ─────────

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function plainFromUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function utcOf(plain: string): number {
  const [y, m, d] = plain.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Today in Riyadh, whatever the browser's time zone. */
export function riyadhToday(now = Date.now()): string {
  return plainFromUtc(new Date(now + RIYADH_OFFSET_MS));
}

export function addDays(plain: string, days: number): string {
  return plainFromUtc(new Date(utcOf(plain) + days * DAY_MS));
}

/** Days in the period, both ends included ("2026-11-01" → "2026-11-30" = 30). */
export function periodDays(from: string, to: string): number {
  return Math.round((utcOf(to) - utcOf(from)) / DAY_MS) + 1;
}

/** The last `days` days ending today, both ends included. */
export function lastDays(days: number, today = riyadhToday()): { from: string; to: string } {
  return { from: addDays(today, -(days - 1)), to: today };
}
