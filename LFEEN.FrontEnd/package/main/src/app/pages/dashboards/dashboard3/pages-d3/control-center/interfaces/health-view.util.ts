import { TranslateService } from '@ngx-translate/core';
import { JsonObject, asUtc } from './ops-alerts.model';

// GET insights/health returns one entry per app + platform:
//   { bucketMinutes: 15, items: [{ app, platform, status, requests, errors5xx, errors4xx,
//     errorRatePercent, p95LatencyMs, activeInstallsToday, series: [...] }] }
// Each item becomes one block in the app's card: its status, its numbers (known ones first,
// in HEALTH_METRIC_ORDER) and a sparkline drawn from its own `series`. Settings are read
// generically: every scalar becomes a form field (nested objects by dotted path). Known keys
// get proper labels from d3.controlCenter.alerts.fields.<key>.

export interface HealthMetric {
  key: string;
  value: number;
  /** Rates/ratios (key mentions rate/percent/ratio) are shown with a % sign. */
  percent: boolean;
}

export interface HealthPoint {
  atUtc: string | null;
  value: number;
}

/** One app + platform row of the health response. */
export interface HealthEntry {
  /** "Android" / "Ios" / "Web", as the API sends it; null when the payload has none. */
  platform: string | null;
  /**
   * True for the `items` row the core sends with `platform: null`: requests it couldn't tie to a
   * platform (no X-Platform / X-Channel header). False for a bare single-entry response, which
   * simply has no platform field.
   */
  unknownPlatform: boolean;
  /** e.g. "Healthy" / "Degraded". */
  status: string | null;
  metrics: HealthMetric[];
  points: HealthPoint[];
  /** Which numeric field of the points is plotted. */
  seriesKey: string | null;
  /**
   * Minutes the `status` is judged on (the core's evaluation window, e.g. 5) — not the selected
   * range the numbers cover. Null when the API doesn't send it.
   */
  windowMinutes: number | null;
}

export interface HealthView {
  /** Width of one series point, e.g. 15. */
  bucketMinutes: number | null;
  entries: HealthEntry[];
}

const TIME_KEYS = ['bucketStartUtc', 'bucketUtc', 'startUtc', 'timeUtc', 'atUtc', 'timestamp', 'time', 'bucket', 'hour', 'date', 'from', 'start'];
/** Traffic first: an error series is usually flat at 0 and reads as "no data". */
const SERIES_PREFERENCE = ['requests', 'count', 'total', 'errors5xx', 'errors', 'errorCount', 'errorRatePercent', 'errorRate', 'value'];
const STATUS_KEYS = ['status', 'healthStatus', 'state', 'level'];
/** Shown first and in this order; any other number follows. */
const HEALTH_METRIC_ORDER = ['requests', 'errorRatePercent', 'errors5xx', 'errors4xx', 'p95LatencyMs', 'activeInstallsToday'];
/** Numbers that describe the response, not the app's health. */
const NOT_A_METRIC = /^(bucketMinutes|windowMinutes|evaluationWindowMinutes|days|take|id)$/i;
const MAX_METRICS = 6;
const MAINTENANCE_METRIC = 'maintenance503';
const UPDATE_REQUIRED_METRIC = 'updateRequired426';
const WINDOW_KEYS = ['windowMinutes', 'evaluationWindowMinutes'];

function readWindow(obj: JsonObject): number | null {
  const key = WINDOW_KEYS.find(k => isNumber(obj[k]) && (obj[k] as number) > 0);
  return key ? obj[key] as number : null;
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is JsonObject => !!v && typeof v === 'object' && !Array.isArray(v);

export function isPercentKey(key: string): boolean {
  return /(rate|percent|ratio|pct)$/i.test(key) || /percent/i.test(key);
}

/** "errorRatePercent" is already 0–100; a bare "errorRate" may be a 0–1 fraction. */
export function isAlreadyPercent(key: string): boolean {
  return /(percent|pct)/i.test(key);
}

function readSeries(arrays: unknown[][]): { points: HealthPoint[]; key: string | null } {
  for (const arr of arrays) {
    // A bare list of numbers: one value per bucket, no timestamps.
    if (arr.length && arr.every(isNumber)) {
      return { key: null, points: (arr as number[]).map(value => ({ atUtc: null, value })) };
    }
    const rows = arr.filter(isObject);
    if (!rows.length) continue;
    const sample = rows[0];
    const numericKeys = Object.keys(sample).filter(k => isNumber(sample[k]));
    if (!numericKeys.length) continue;
    const key = SERIES_PREFERENCE.find(k => numericKeys.includes(k)) ?? numericKeys[0];
    const timeKey = TIME_KEYS.find(k => typeof sample[k] === 'string')
      ?? Object.keys(sample).find(k => typeof sample[k] === 'string' && !Number.isNaN(Date.parse(sample[k] as string)));
    return {
      key,
      points: rows.map(r => ({ atUtc: timeKey ? asUtc(r[timeKey]) : null, value: isNumber(r[key]) ? r[key] as number : 0 })),
    };
  }
  return { points: [], key: null };
}

function readEntry(item: JsonObject, fallbackWindow: number | null, fromItems: boolean): HealthEntry {
  const numbers = Object.entries(item).filter(([k, v]) => isNumber(v) && !NOT_A_METRIC.test(k)) as [string, number][];
  const rank = (k: string) => {
    // 503s from maintenance mode and 426s from a forced update matter only while they happen:
    // then they sit right after the 5xx count so the 6-metric cap can't drop them. At 0 they keep
    // their usual place at the end.
    if (k === MAINTENANCE_METRIC && (item[k] as number) > 0) return HEALTH_METRIC_ORDER.indexOf('errors5xx') + 0.5;
    if (k === UPDATE_REQUIRED_METRIC && (item[k] as number) > 0) return HEALTH_METRIC_ORDER.indexOf('errors5xx') + 0.6;
    const i = HEALTH_METRIC_ORDER.indexOf(k);
    return i === -1 ? HEALTH_METRIC_ORDER.length : i;
  };
  const metrics = numbers
    .sort(([a], [b]) => rank(a) - rank(b))
    .slice(0, MAX_METRICS)
    .map(([key, value]) => ({ key, value, percent: isPercentKey(key) }));
  const statusKey = STATUS_KEYS.find(k => typeof item[k] === 'string');
  // The item's own `series` first; any other array of points as a fallback.
  const arrays = [item['series'], item['points'], ...Object.values(item)].filter(Array.isArray) as unknown[][];
  const series = readSeries(arrays);
  const platform = typeof item['platform'] === 'string' && item['platform'] ? item['platform'] as string : null;
  return {
    platform,
    unknownPlatform: fromItems && !platform,
    status: statusKey ? item[statusKey] as string : null,
    metrics,
    points: series.points,
    seriesKey: series.key,
    windowMinutes: readWindow(item) ?? fallbackWindow,
  };
}

export function readHealth(body: unknown): HealthView {
  const obj = isObject(body) ? body : {};
  const bucketMinutes = isNumber(obj['bucketMinutes']) ? obj['bucketMinutes'] as number : null;
  const windowMinutes = readWindow(obj);
  const items = Array.isArray(obj['items']) ? (obj['items'] as unknown[]).filter(isObject) : null;
  // Without `items` the whole response is read as a single entry.
  const entries = items ? items.map(i => readEntry(i, windowMinutes, true)) : [readEntry(obj, windowMinutes, false)];
  return {
    bucketMinutes,
    entries: entries
      .filter(e => e.metrics.length || e.points.length || e.status)
      // The unknown-platform row goes after the real platforms whatever order the API uses
      // (sort is stable, so the others keep theirs).
      .sort((a, b) => Number(a.unknownPlatform) - Number(b.unknownPlatform)),
  };
}

/**
 * Label for a server field: translated when known, otherwise "errorRateThreshold" → "Error rate threshold"
 * and a trailing status code is set apart: "someCode418" → "Some code (418)".
 */
export function fieldLabel(path: string, translate: TranslateService): string {
  const leaf = path.split('.').pop() ?? path;
  const key = `d3.controlCenter.alerts.fields.${leaf}`;
  const translated = translate.instant(key);
  if (translated && translated !== key) return translated;
  const code = /^(.*[a-zA-Z])(\d{3})$/.exec(leaf);
  const name = code ? code[1] : leaf;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  return code ? `${label} (${code[2]})` : label;
}

/** Path prefix shown above nested settings ("client.android.errorRate" → "client · android"). */
export function fieldGroup(path: string): string {
  return path.split('.').slice(0, -1).join(' · ');
}

// ── Settings form ─────────────────────────────────────────────

export type SettingKind = 'number' | 'boolean' | 'text';

export interface SettingField {
  path: string;
  kind: SettingKind;
  value: number | boolean | string | null;
}

export interface SettingBounds {
  min: number;
  max: number;
}

/**
 * Ranges the core enforces on PUT insights/health/settings
 * (UpdateAppHealthAlertSettingsCommandHandler). Checked in the form so an out-of-range value
 * is caught under its field instead of coming back as the server's sentence. Fields not listed
 * here have no local range and are left to the server.
 */
const SETTING_BOUNDS: Record<string, SettingBounds> = {
  windowMinutes: { min: 1, max: 60 },
  minRequests: { min: 1, max: 1_000_000 },
  errorRatePercent: { min: 0.1, max: 100 },
  updateRequiredPercent: { min: 0.1, max: 100 },
  latencyP95WarningMs: { min: 50, max: 60_000 },
};

/** Allowed range for a settings field (by its last path segment), or null when it has none. */
export function settingBounds(path: string): SettingBounds | null {
  const leaf = path.split('.').pop() ?? path;
  return Object.prototype.hasOwnProperty.call(SETTING_BOUNDS, leaf) ? SETTING_BOUNDS[leaf] : null;
}

/** Fields the server owns and the admin must not edit. */
const READ_ONLY_SETTINGS = /^(id|updatedAt(Utc)?|updatedBy|createdAt(Utc)?|version|etag|rowVersion)$/i;

export function settingFields(body: unknown, prefix = ''): SettingField[] {
  if (!isObject(body)) return [];
  const fields: SettingField[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (READ_ONLY_SETTINGS.test(key)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (isObject(value)) fields.push(...settingFields(value, path));
    else if (typeof value === 'number') fields.push({ path, kind: 'number', value });
    else if (typeof value === 'boolean') fields.push({ path, kind: 'boolean', value });
    else if (typeof value === 'string' || value === null) fields.push({ path, kind: 'text', value });
    // Arrays are left as they are and sent back untouched.
  }
  return fields;
}

/** Writes the edited values into a deep copy of what the server sent, so unknown fields round-trip. */
export function applySettings(original: unknown, values: Record<string, number | boolean | string | null>): JsonObject {
  const copy = structuredClone(isObject(original) ? original : {}) as JsonObject;
  for (const [path, value] of Object.entries(values)) {
    const parts = path.split('.');
    let target = copy;
    for (const part of parts.slice(0, -1)) {
      if (!isObject(target[part])) target[part] = {};
      target = target[part] as JsonObject;
    }
    target[parts[parts.length - 1]] = value;
  }
  return copy;
}

// ── Sparkline ─────────────────────────────────────────────────

/** SVG polyline points in a 0..width × 0..height box (y grows downward). */
export function sparklinePath(points: HealthPoint[], width: number, height: number): { line: string; area: string } | null {
  if (points.length < 2) return null;
  const values = points.map(p => p.value);
  const max = Math.max(...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const pad = 2;
  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = pad + (1 - (v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return {
    line: coords.join(' '),
    area: `0,${height} ${coords.join(' ')} ${width},${height}`,
  };
}
