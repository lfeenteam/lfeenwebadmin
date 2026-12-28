import {
  RIDE_FEATURES_ALL_ON, RIDE_PAYMENTS_ALL_ON, RIDE_PAYMENT_METHODS, RideCityFeatureRow, RideCityFeatures,
  RideLaunchFlags, RideLaunchFlagsShape, RideLaunchStamp, RidePaymentKey, RidePayments, RideTripFeatures,
  RideZonePaymentRow,
} from '../interfaces/ride-launch.model';

/**
 * TAS-3726: reads the city-features and launch-flags relays. Their exact JSON is in
 * Documentation/Ride/RIDE_ZONES_CATEGORIES_ADMIN_AR.md (backend repo); the readers accept the usual
 * shapes (a bare array, an { data | items | rows } envelope, camelCase field names) and throw
 * RideLaunchShapeError on anything else, so the page shows that part as unavailable instead of
 * guessing. A save is checked by reading back (the page compares), never trusted blindly.
 */
export class RideLaunchShapeError extends Error {
  constructor(what: string) {
    super(`Unrecognised ${what} response`);
    this.name = 'RideLaunchShapeError';
  }
}

const METHOD_PATTERNS: Record<RidePaymentKey, RegExp> = {
  cash: /cash/i,
  transfer: /transfer|bank/i,
  card: /card/i,
};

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

function methodOf(name: string): RidePaymentKey | null {
  if (/avail|configur/i.test(name)) return null; // cardAvailable is not a method switch
  return RIDE_PAYMENT_METHODS.find((m) => METHOD_PATTERNS[m].test(name)) ?? null;
}

function detectShape(list: Record<string, any>[]): RideLaunchFlagsShape {
  // One boolean field per method.
  const fields: Partial<Record<RidePaymentKey, string>> = {};
  for (const row of list) for (const [k, v] of Object.entries(row)) {
    const m = typeof v === 'boolean' ? methodOf(k) : null;
    if (m && !fields[m]) fields[m] = k;
  }
  if (Object.keys(fields).length) return { kind: 'fields', fields };

  // An array of allowed method names.
  for (const row of list) for (const [k, v] of Object.entries(row)) {
    if (Array.isArray(v) && v.every((x) => typeof x === 'string') && /method|payment|allowed/i.test(k)) {
      const names: Partial<Record<RidePaymentKey, string>> = {};
      for (const r of list) for (const n of (Array.isArray(r[k]) ? r[k] : [])) { const m = methodOf(n); if (m && !names[m]) names[m] = n; }
      for (const m of RIDE_PAYMENT_METHODS) names[m] ??= m === 'transfer' ? 'BankTransfer' : m[0].toUpperCase() + m.slice(1);
      return { kind: 'list', field: k, names };
    }
  }

  // One row per flag key with an enabled value.
  const keyField = ['key', 'flag', 'flagKey', 'name'].find((f) => list.some((r) => typeof r[f] === 'string'));
  const enabledField = ['enabled', 'isEnabled', 'value'].find((f) => list.some((r) => typeof r[f] === 'boolean'));
  if (keyField && enabledField) {
    const keys: Partial<Record<RidePaymentKey, string>> = {};
    for (const r of list) { const m = typeof r[keyField] === 'string' ? methodOf(r[keyField]) : null; if (m && !keys[m]) keys[m] = r[keyField]; }
    if (Object.keys(keys).length) return { kind: 'flags', keyField, enabledField, keys };
  }
  throw new RideLaunchShapeError('launch-flags');
}

function shapeMethods(shape: RideLaunchFlagsShape): RidePaymentKey[] {
  const map = shape.kind === 'fields' ? shape.fields : shape.kind === 'list' ? shape.names : shape.keys;
  return RIDE_PAYMENT_METHODS.filter((m) => !!map[m]);
}

export function normalizeLaunchFlags(raw: unknown): RideLaunchFlags {
  const body = unwrap(raw);
  const list = listOf(body);
  if (!list) throw new RideLaunchShapeError('launch-flags');
  const cardFlag = isObject(body) ? [body['cardAvailable'], body['cardPaymentsAvailable'], body['lfeenPaymentsConfigured']].map(bool).find((b) => b !== null) ?? null : null;
  const rowsIn = list.filter(isObject);
  if (!rowsIn.length) {
    // No rows yet = nothing closed anywhere; the methods are still the three Ride knows.
    return { platform: null, rows: [], methods: [...RIDE_PAYMENT_METHODS], shape: { kind: 'fields', fields: { cash: 'cashEnabled', transfer: 'transferEnabled', card: 'cardEnabled' } }, cardAvailable: cardFlag };
  }
  const shape = detectShape(rowsIn);

  // Group by zone (a flags-shaped list has one row per zone and method).
  const byZone = new Map<string, RideZonePaymentRow>();
  let rowCard: boolean | null = null;
  for (const o of rowsIn) {
    const zone = zoneCodeOf(o);
    if (!zone.platform && !zone.code) continue;
    const key = zone.code ?? '';
    const row = byZone.get(key) ?? { zoneCode: zone.code, values: { ...RIDE_PAYMENTS_ALL_ON }, ...stampOf(o) };
    const avail = bool(o['cardAvailable']);
    if (avail !== null) rowCard = avail;
    if (shape.kind === 'fields') {
      for (const [m, f] of Object.entries(shape.fields) as [RidePaymentKey, string][]) { const b = bool(o[f]); if (b !== null) row.values[m] = b; }
    } else if (shape.kind === 'list') {
      const names: string[] = Array.isArray(o[shape.field]) ? o[shape.field] : [];
      for (const m of RIDE_PAYMENT_METHODS) row.values[m] = names.some((n) => methodOf(n) === m);
    } else {
      const m = typeof o[shape.keyField] === 'string' ? methodOf(o[shape.keyField]) : null;
      const b = bool(o[shape.enabledField]);
      if (m && b !== null) row.values[m] = b;
      const s = stampOf(o);
      if (s.updatedAtUtc && (!row.updatedAtUtc || s.updatedAtUtc > row.updatedAtUtc)) Object.assign(row, s);
    }
    byZone.set(key, row);
  }
  const rows = [...byZone.values()];
  return {
    platform: rows.find((r) => r.zoneCode === null) ?? null,
    rows: rows.filter((r) => r.zoneCode !== null),
    methods: shapeMethods(shape),
    shape,
    cardAvailable: cardFlag ?? rowCard,
  };
}

/** What applies in a zone: its own row, else a platform row, else everything on. */
export function effectivePayments(f: RideLaunchFlags, zoneCode: string): RidePayments {
  const own = f.rows.find((r) => r.zoneCode === zoneCode);
  return { ...(own ?? f.platform)?.values ?? RIDE_PAYMENTS_ALL_ON };
}

/**
 * The PUT bodies for one change, in the shape the rows came in. A flags-shaped API gets one body for
 * the changed method; the other shapes get the zone's full set (unsent methods would keep or reset
 * their value depending on the API, so all of them are sent).
 */
export function launchFlagsBodies(shape: RideLaunchFlagsShape, zoneCode: string, next: RidePayments, changed: RidePaymentKey): Record<string, unknown>[] {
  if (shape.kind === 'fields') {
    const body: Record<string, unknown> = { zoneCode };
    for (const [m, f] of Object.entries(shape.fields) as [RidePaymentKey, string][]) body[f] = next[m];
    return [body];
  }
  if (shape.kind === 'list') {
    const names = RIDE_PAYMENT_METHODS.filter((m) => next[m] && shape.names[m]).map((m) => shape.names[m]!);
    return [{ zoneCode, [shape.field]: names }];
  }
  const key = shape.keys[changed];
  return key ? [{ zoneCode, [shape.keyField]: key, [shape.enabledField]: next[changed] }] : [];
}

export function samePayments(a: RidePayments, b: RidePayments, methods: readonly RidePaymentKey[]): boolean {
  return methods.every((m) => a[m] === b[m]);
}

export function sameFeatures(a: RideTripFeatures, b: RideTripFeatures): boolean {
  return a.chat === b.chat && a.share === b.share && a.sos === b.sos;
}
