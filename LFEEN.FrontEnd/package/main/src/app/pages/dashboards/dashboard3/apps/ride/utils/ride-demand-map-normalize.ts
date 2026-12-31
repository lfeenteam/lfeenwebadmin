import { Params } from '@angular/router';
import {
  RIDE_DEMAND_CELL_METERS, RIDE_DEMAND_DEFAULT_MINUTES, RIDE_DEMAND_MINUTES, RideDemandCell, RideDemandLevel, RideDemandMap,
  RideDemandMinutes,
} from '../interfaces/ride-demand-map.model';

type Raw = Record<string, any> | null;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
/** A count as Ride sent it; a missing one reads 0 (never rounded or summed here). */
const count = (v: unknown): number => num(v) ?? 0;
/** A captains' count that may be null (locations unavailable): kept null, never turned into 0. */
const maybeCount = (v: unknown): number | null => num(v);

const LEVELS: readonly RideDemandLevel[] = ['normal', 'medium', 'high'];
const level = (v: unknown): RideDemandLevel | null => {
  const s = str(v)?.toLowerCase();
  return s && (LEVELS as readonly string[]).includes(s) ? (s as RideDemandLevel) : null;
};

function toCell(raw: unknown): RideDemandCell | null {
  const x = obj(raw);
  const lat = num(x?.['lat']);
  const lng = num(x?.['lng']);
  if (!x || lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return {
    lat,
    lng,
    level: level(x['level']),
    requests: count(x['requests']),
    riders: count(x['riders']),
    noCaptain: count(x['noCaptain']),
    onlineDrivers: maybeCount(x['onlineDrivers']),
    nearbyDrivers: maybeCount(x['nearbyDrivers']),
  };
}

/** Ride's answer as the page reads it. Every number stays exactly as Ride sent it. */
export function toDemandMap(raw: unknown): RideDemandMap {
  const x = obj(raw) ?? {};
  const s = obj(x['summary']) ?? {};
  const size = num(x['cellSizeMeters']);
  return {
    generatedAtUtc: str(x['generatedAtUtc']),
    cellSizeMeters: size && size > 0 ? size : RIDE_DEMAND_CELL_METERS,
    minutes: num(x['minutes']) ?? RIDE_DEMAND_DEFAULT_MINUTES,
    zoneCode: str(x['zoneCode']),
    categoryKey: str(x['categoryKey']),
    summary: {
      requests: count(s['requests']),
      riders: count(s['riders']),
      noCaptain: count(s['noCaptain']),
      onlineDrivers: maybeCount(s['onlineDrivers']),
    },
    cells: (Array.isArray(x['cells']) ? x['cells'] : []).map(toCell).filter((c): c is RideDemandCell => !!c),
  };
}

/** A square's identity across refreshes: its centre (the grid doesn't move). */
export function demandCellKey(c: Pick<RideDemandCell, 'lat' | 'lng'>): string {
  return `${c.lat.toFixed(5)},${c.lng.toFixed(5)}`;
}

const METERS_PER_DEGREE_LAT = 111_320;

/** The square on the ground: half its side each way from the centre. */
export function demandCellBounds(c: Pick<RideDemandCell, 'lat' | 'lng'>, sizeMeters: number): { north: number; south: number; east: number; west: number } {
  const half = sizeMeters / 2;
  const dLat = half / METERS_PER_DEGREE_LAT;
  const dLng = half / (METERS_PER_DEGREE_LAT * Math.max(Math.cos((c.lat * Math.PI) / 180), 0.01));
  return { north: c.lat + dLat, south: c.lat - dLat, east: c.lng + dLng, west: c.lng - dLng };
}

/** True when Ride says the captains' locations aren't available now (level / captains sent as null). */
export function driversUnavailable(map: RideDemandMap): boolean {
  return map.summary.onlineDrivers === null || map.cells.some((c) => c.level === null);
}

const RANK: Record<RideDemandLevel, number> = { high: 2, medium: 1, normal: 0 };

/**
 * The squares that need attention, most pressing first: high then medium (by riders, then requests
 * without a captain). Without the captains' locations there is no level, so every square with
 * requests is listed, by riders.
 */
export function pressureCells(cells: RideDemandCell[]): RideDemandCell[] {
  const list = cells.filter((c) => (c.level === null ? c.requests > 0 : RANK[c.level] > 0));
  return list.sort((a, b) =>
    (b.level ? RANK[b.level] : 0) - (a.level ? RANK[a.level] : 0) || b.riders - a.riders || b.noCaptain - a.noCaptain);
}

const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

/** ?zone=&category=&minutes= of the page; anything unknown falls back to every zone / category and 15 minutes. */
export function readDemandState(p: Params): { zone: string | null; category: string | null; minutes: RideDemandMinutes } {
  const zone = typeof p['zone'] === 'string' && CODE.test(p['zone']) ? p['zone'] : null;
  const category = typeof p['category'] === 'string' && CODE.test(p['category']) ? p['category'] : null;
  const m = Number(p['minutes']);
  const minutes = (RIDE_DEMAND_MINUTES as readonly number[]).includes(m) ? (m as RideDemandMinutes) : RIDE_DEMAND_DEFAULT_MINUTES;
  return { zone, category, minutes };
}
