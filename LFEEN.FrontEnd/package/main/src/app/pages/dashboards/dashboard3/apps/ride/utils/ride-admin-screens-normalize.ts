import { HttpErrorResponse } from '@angular/common/http';
import { RideExpiringDocument, RideExpiryPage, RideFareSimulation } from '../interfaces/ride-admin-screens.model';

/**
 * TAS-3728: reading the relay's answers for A-012 (document-expiry) and A-019 (pricing-rules/simulate),
 * defensively like the other Ride relays: a missing number is 0, a missing text is null, and an answer
 * still wrapped in the Ride envelope ({ success, data }) is unwrapped.
 */

type Raw = Record<string, any>;
const obj = (v: unknown): Raw | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
const int = (v: unknown): number => Math.round(num(v) ?? 0);
const bool = (v: unknown): boolean => v === true || v === 'true';

/** The Ride envelope's `data` when the answer still carries it (it has none of the expected fields). */
function unwrap(raw: unknown, field: string): Raw | null {
  const o = obj(raw);
  if (!o) return null;
  if (field in o) return o;
  const data = obj(o['data']);
  return data && field in data ? data : o;
}

export function toExpiringDocument(raw: unknown): RideExpiringDocument | null {
  const r = obj(raw);
  const driverId = str(r?.['driverId']);
  const typeKey = str(r?.['documentTypeKey']);
  const expiresOn = str(r?.['expiresOn']);
  if (!r || !driverId || !typeKey || !expiresOn) return null;
  const daysLeft = int(r['daysLeft']);
  return {
    driverId,
    driverNameAr: str(r['driverNameAr']),
    driverNameEn: str(r['driverNameEn']),
    plateNumber: str(r['plateNumber']),
    documentTypeKey: typeKey.toLowerCase(),
    expiresOn: expiresOn.slice(0, 10),
    daysLeft,
    isExpired: typeof r['isExpired'] === 'boolean' ? r['isExpired'] : daysLeft < 0,
    vehicleId: str(r['vehicleId']),
    hasPendingRenewal: bool(r['hasPendingRenewal']),
    isOnline: bool(r['isOnline']),
    cityZoneCode: str(r['cityZoneCode'])?.toLowerCase() ?? null,
  };
}

export function toExpiryPage(raw: unknown): RideExpiryPage {
  const r = unwrap(raw, 'items');
  const list = Array.isArray(r?.['items']) ? (r!['items'] as unknown[]) : Array.isArray(raw) ? (raw as unknown[]) : [];
  const items = list.map(toExpiringDocument).filter((x): x is RideExpiringDocument => !!x);
  const totalCount = num(r?.['totalCount']) ?? items.length;
  const pageSize = Math.max(1, int(r?.['pageSize']) || items.length || 1);
  const expiredCount = num(r?.['expiredCount']) ?? items.filter((d) => d.isExpired).length;
  return {
    items,
    pageNumber: Math.max(1, int(r?.['pageNumber']) || 1),
    pageSize,
    totalCount,
    totalPages: num(r?.['totalPages']) ?? (totalCount ? Math.ceil(totalCount / pageSize) : 0),
    expiredCount,
    expiringSoonCount: num(r?.['expiringSoonCount']) ?? Math.max(0, totalCount - expiredCount),
  };
}

export function toFareSimulation(raw: unknown): RideFareSimulation | null {
  const r = unwrap(raw, 'fareHalalas');
  if (!r || num(r['fareHalalas']) === null) return null;
  return {
    zoneCode: str(r['zoneCode']) ?? '',
    categoryKey: str(r['categoryKey']) ?? '',
    distanceMeters: int(r['distanceMeters']),
    durationSeconds: int(r['durationSeconds']),
    isRouteEstimate: bool(r['isRouteEstimate']),
    baseFareHalalas: int(r['baseFareHalalas']),
    distanceHalalas: int(r['distanceHalalas']),
    timeHalalas: int(r['timeHalalas']),
    minimumApplied: bool(r['minimumApplied']),
    fareHalalas: int(r['fareHalalas']),
    commissionRuleId: str(r['commissionRuleId']),
    commissionHalalas: int(r['commissionHalalas']),
    driverNetHalalas: int(r['driverNetHalalas']),
    fareExcludingVatHalalas: int(r['fareExcludingVatHalalas']),
    vatHalalas: int(r['vatHalalas']),
    hasFeeRule: bool(r['hasFeeRule']),
    cancelFeeHalalas: int(r['cancelFeeHalalas']),
    cancelFreeMinutes: int(r['cancelFreeMinutes']),
    waitPerMinuteHalalas: int(r['waitPerMinuteHalalas']),
    waitFreeMinutes: int(r['waitFreeMinutes']),
    waitMaxMinutes: int(r['waitMaxMinutes']),
    feeDriverSharePercent: num(r['feeDriverSharePercent']) ?? 0,
  };
}

/** The API's error code (errorCode / code, at the top or under error), or null. */
export function rideErrorCode(err: unknown): string | null {
  if (!(err instanceof HttpErrorResponse)) return null;
  const body = obj(err.error);
  return str(body?.['errorCode']) ?? str(body?.['code']) ?? str(obj(body?.['error'])?.['code']) ?? null;
}

/** "24.7136, 46.6753" (copied from a map) → a point; null when it isn't a valid one. */
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const parts = text.trim().replace(/[،؛;]/g, ',').split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}
