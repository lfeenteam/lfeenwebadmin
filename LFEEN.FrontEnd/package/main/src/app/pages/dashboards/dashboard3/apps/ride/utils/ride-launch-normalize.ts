import {
  RIDE_FEATURES_ALL_ON, RIDE_PAYMENTS_ALL_ON, RIDE_PAYMENT_METHODS, RideCityFeatureRow, RideCityFeatures,
  RideLaunchFlagRow, RideLaunchFlags, RideLaunchStamp, RidePaymentKey, RidePayments, RideTripFeatures,
} from '../interfaces/ride-launch.model';

/**
 * TAS-3726: reads the city-features and launch-flags relays (Documentation/Ride/
 * RIDE_ZONES_CATEGORIES_ADMIN_AR.md; launch-flags confirmed by Alaa on the task, 30/12). Both answer
 * a bare array; an answer in another shape throws RideLaunchShapeError, so the page shows that part
 * as unavailable instead of guessing. A save is checked by reading back, never trusted blindly.
 */
export class RideLaunchShapeError extends Error {
  constructor(what: string) {
    super(`Unrecognised ${what} response`);
    this.name = 'RideLaunchShapeError';
  }
}

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Drops a { success, data } envelope. */
function unwrap(raw: unknown): unknown {
  if (isObject(raw) && 'data' in raw && ('success' in raw || 'errorCode' in raw || Object.keys(raw).length === 1)) return raw['data'];
  return raw;
}

/** The array of rows: the value itself, or its data / items / rows / flags / zones list. */
function listOf(raw: unknown, keys = ['items', 'rows', 'flags', 'zones', 'data']): any[] | null {
  if (Array.isArray(raw)) return raw;
  if (!isObject(raw)) return null;
  for (const k of keys) if (Array.isArray(raw[k])) return raw[k];
  return null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function bool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
}

/**
 * A row's zone: zoneCode / zone (string or { code }). null = the platform row. A bare `code` is not
 * read as the zone: on a flag row it is the flag's own key.
 */
function zoneCodeOf(o: Record<string, any>): { code: string | null; platform: boolean } {
  const code = str(o['zoneCode']) ?? str(o['zone']?.code) ?? str(o['zone']) ?? str(o['serviceZoneCode']);
  const scope = str(o['scope'])?.toLowerCase();
  const hasZoneId = str(o['zoneId']) !== null || typeof o['zoneId'] === 'number';
  if (scope === 'platform' || o['isPlatform'] === true) return { code: null, platform: true };
  return { code, platform: !code && !hasZoneId };
}

function stampOf(o: Record<string, any>): RideLaunchStamp {
  return {
    updatedAtUtc: str(o['updatedAtUtc']) ?? str(o['updatedAt']) ?? str(o['modifiedAtUtc']) ?? null,
    updatedBy: str(o['updatedBy']) ?? str(o['updatedByName']) ?? str(o['modifiedBy']) ?? null,
  };
}

// ── City features ────────────────────────────────────────────────────────────

function featureRow(o: unknown, forcePlatform = false): RideCityFeatureRow | null {
  if (!isObject(o)) return null;
  const pick = (...keys: string[]) => keys.map((k) => bool(o[k])).find((b) => b !== null) ?? true;
  const zone = zoneCodeOf(o);
  if (!forcePlatform && !zone.platform && !zone.code) return null; // a zone we can't name (id only)
  return {
    zoneCode: forcePlatform ? null : zone.code,
    values: {
      chat: pick('chatEnabled', 'chat', 'isChatEnabled'),
      share: pick('shareEnabled', 'share', 'tripShareEnabled', 'isShareEnabled'),
      sos: pick('sosEnabled', 'sos', 'isSosEnabled'),
    },
    ...stampOf(o),
  };
}

function looksLikeFeatureRow(o: unknown): boolean {
  return isObject(o) && ['chatEnabled', 'shareEnabled', 'sosEnabled', 'chat', 'share', 'sos'].some((k) => k in o);
}

export function normalizeCityFeatures(raw: unknown): RideCityFeatures {
  const body = unwrap(raw);
  // { platform: {...} | null, zones: [...] }
  if (isObject(body) && ('platform' in body || 'zones' in body) && !Array.isArray(body['items'])) {
    const zonesList = Array.isArray(body['zones']) ? body['zones'] : [];
    if (body['platform'] != null && !looksLikeFeatureRow(body['platform'])) throw new RideLaunchShapeError('city-features');
    return {
      platform: body['platform'] ? featureRow(body['platform'], true) : null,
      zones: zonesList.map((z: unknown) => featureRow(z)).filter((r): r is RideCityFeatureRow => !!r && r.zoneCode !== null),
    };
  }
  const list = listOf(body);
  if (!list) throw new RideLaunchShapeError('city-features');
  if (list.length && !list.some(looksLikeFeatureRow)) throw new RideLaunchShapeError('city-features');
  const rows = list.map((o) => featureRow(o)).filter((r): r is RideCityFeatureRow => !!r);
  return { platform: rows.find((r) => r.zoneCode === null) ?? null, zones: rows.filter((r) => r.zoneCode !== null) };
}

/** What applies in a zone: its own row, else the platform row, else everything on. */
export function effectiveFeatures(f: RideCityFeatures, zoneCode: string | null): RideTripFeatures {
  const own = zoneCode ? f.zones.find((z) => z.zoneCode === zoneCode) : null;
  return { ...(own ?? f.platform)?.values ?? RIDE_FEATURES_ALL_ON };
}

export function hasOwnFeatures(f: RideCityFeatures, zoneCode: string): boolean {
  return f.zones.some((z) => z.zoneCode === zoneCode);
}

/**
 * The PUT body. All three values are always sent: a new zone row would otherwise start the unsent
 * ones as on, not as the platform row has them.
 */
export function cityFeaturesBody(zoneCode: string | null, v: RideTripFeatures): Record<string, unknown> {
  return { zoneCode, chatEnabled: v.chat, shareEnabled: v.share, sosEnabled: v.sos };
}

// ── Launch flags (payment methods) ───────────────────────────────────────────

/** Ride's method names; the API always reads them back in lowercase (card synonyms come back as "card"). */
function methodOf(v: unknown): RidePaymentKey | null {
  const s = str(v)?.toLowerCase();
  return s && (RIDE_PAYMENT_METHODS as readonly string[]).includes(s) ? (s as RidePaymentKey) : null;
}

function launchFlagRow(o: unknown): RideLaunchFlagRow | null {
  if (!isObject(o) || typeof o['isEnabled'] !== 'boolean') return null;
  const method = o['paymentMethod'] == null ? null : methodOf(o['paymentMethod']);
  if (o['paymentMethod'] != null && !method) return null; // a method this screen doesn't set (hostAccount…)
  return {
    flagId: str(o['flagId']) ?? (typeof o['flagId'] === 'number' ? String(o['flagId']) : null),
    zoneCode: str(o['zoneCode']),
    categoryKey: str(o['categoryKey']),
    paymentMethod: method,
    isEnabled: o['isEnabled'],
    isPilot: o['isPilot'] === true,
    ...stampOf(o),
  };
}

/** GET api/admin/ride/launch-flags: a bare array of RideLaunchFlagDto (an envelope is tolerated). */
export function normalizeLaunchFlags(raw: unknown): RideLaunchFlags {
  const list = listOf(unwrap(raw), ['items', 'rows', 'data']);
  if (!list) throw new RideLaunchShapeError('launch-flags');
  if (list.length && !list.some((o) => isObject(o) && typeof o['isEnabled'] === 'boolean')) throw new RideLaunchShapeError('launch-flags');
  return { rows: list.map(launchFlagRow).filter((r): r is RideLaunchFlagRow => !!r) };
}

/**
 * Whether `method` is open in `zoneCode` for any category (the city as a whole), the way Ride's
 * RideLaunchFlags.IsAllowed decides it: only rows whose every set scope matches count (rows for one
 * category don't decide the city as a whole); the most specific of them decide; a tie of several
 * rows goes to closed; no matching row = open.
 */
export function isPaymentOpen(rows: readonly RideLaunchFlagRow[], zoneCode: string, method: RidePaymentKey): boolean {
  const matching = rows.filter((r) =>
    r.categoryKey === null &&
    (r.zoneCode === null || r.zoneCode === zoneCode) &&
    (r.paymentMethod === null || r.paymentMethod === method) &&
    (r.zoneCode !== null || r.paymentMethod !== null));
  if (!matching.length) return true;
  const rank = (r: RideLaunchFlagRow) => (r.zoneCode ? 1 : 0) + (r.paymentMethod ? 1 : 0);
  const top = Math.max(...matching.map(rank));
  return matching.filter((r) => rank(r) === top).every((r) => r.isEnabled);
}

export function effectivePayments(f: RideLaunchFlags, zoneCode: string): RidePayments {
  const out = { ...RIDE_PAYMENTS_ALL_ON };
  for (const m of RIDE_PAYMENT_METHODS) out[m] = isPaymentOpen(f.rows, zoneCode, m);
  return out;
}

/** The city's own rows (zone set, no category): its «آخر تغيير». */
export function zoneFlagRows(f: RideLaunchFlags, zoneCode: string): RideLaunchFlagRow[] {
  return f.rows.filter((r) => r.zoneCode === zoneCode && r.categoryKey === null);
}

/**
 * PUT api/admin/ride/launch-flags for one method in one city: the most specific row for the city
 * as a whole, so it decides over a platform row or a zone-only row. isPilot isn't sent (kept as it is).
 */
export function launchFlagBody(zoneCode: string, method: RidePaymentKey, isEnabled: boolean): Record<string, unknown> {
  return { zoneCode, categoryKey: null, paymentMethod: method, isEnabled };
}

export function sameFeatures(a: RideTripFeatures, b: RideTripFeatures): boolean {
  return a.chat === b.chat && a.share === b.share && a.sos === b.sos;
}

/** GET api/admin/ride/payment-settings: whether cards can really be offered; null = unknown. */
export function cardAvailableOf(raw: unknown): boolean | null {
  const body = unwrap(raw);
  if (!isObject(body)) return null;
  return bool(body['cardEffectivelyAvailable']) ?? bool(body['cardGatewayConfigured']);
}
