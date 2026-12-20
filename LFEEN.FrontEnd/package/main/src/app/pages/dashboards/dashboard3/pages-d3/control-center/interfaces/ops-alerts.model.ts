// Shapes of LFEENAdmin.API /api/app-runtime/alerts* and /insights/* (proxied as-is from the
// core's AdminAppInsightsController; alert rows are Features/OpsAlerts OpsAlertDto).
//
// The proxy passes the core's JSON through unchanged, so enums may arrive as names
// ("Skipped") or as numbers (4) and a few fields have had more than one name. Everything
// goes through normalizeOpsAlert() first — the template never reads the raw DTO.

export type OpsAlertSeverity = 'Info' | 'Warning' | 'High' | 'Critical';
export type OpsAlertStatus = 'Pending' | 'Sent' | 'Failed' | 'Skipped';
export type OpsAlertOperation = 'Open' | 'Resolve';

export const OPS_ALERT_SEVERITIES: OpsAlertSeverity[] = ['Info', 'Warning', 'High', 'Critical'];
export const OPS_ALERT_STATUSES: OpsAlertStatus[] = ['Pending', 'Sent', 'Failed', 'Skipped'];
export const OPS_ALERT_TAKE_OPTIONS = [20, 50, 100, 200] as const;
export const OPS_ALERT_DEFAULT_TAKE = 50;

/** Numeric fallbacks. Status 4 = Skipped is confirmed on test; the rest follow declaration order. */
const SEVERITY_BY_NUMBER: Record<number, OpsAlertSeverity> = { 0: 'Info', 1: 'Warning', 2: 'High', 3: 'Critical' };
const STATUS_BY_NUMBER: Record<number, OpsAlertStatus> = { 0: 'Pending', 1: 'Pending', 2: 'Sent', 3: 'Failed', 4: 'Skipped' };
const OPERATION_BY_NUMBER: Record<number, OpsAlertOperation> = { 0: 'Open', 1: 'Resolve' };

/** Filters sent to GET alerts; empty ones are left out of the query. */
export interface OpsAlertFilter {
  status: OpsAlertStatus | null;
  minSeverity: OpsAlertSeverity | null;
  eventType: string;
  project: string;
  take: number;
}

/** One alert as the screen shows it. Unknown enum values keep their raw text (`*Raw`). */
export interface OpsAlert {
  id: string;
  severity: OpsAlertSeverity | null;
  severityRaw: string;
  title: string;
  message: string;
  eventType: string;
  project: string;
  operation: OpsAlertOperation | null;
  operationRaw: string;
  status: OpsAlertStatus | null;
  statusRaw: string;
  attempts: number;
  lastError: string | null;
  createdAtUtc: string | null;
  sentAtUtc: string | null;
  externalUrl: string | null;
  externalCode: string | null;
  /** Parsed `details` (a JSON string is parsed; anything else kept as is). */
  details: unknown;
  /** The row exactly as the API sent it — shown in the drawer. */
  raw: Record<string, unknown>;
}

export type HealthApp = 'client' | 'host' | 'service' | 'driver';
export type HealthRange = 'LastHour' | 'Last24Hours' | 'Last7Days';
/** null = every platform (the query parameter is left out). */
export type HealthPlatform = 'android' | 'ios' | null;

export const HEALTH_APPS: { value: HealthApp; labelKey: string }[] = [
  { value: 'client', labelKey: 'd3.controlCenter.apps.Client' },
  { value: 'host', labelKey: 'd3.controlCenter.apps.Host' },
  { value: 'service', labelKey: 'd3.controlCenter.apps.ServiceApp' },
  { value: 'driver', labelKey: 'd3.controlCenter.apps.Driver' },
];

export const HEALTH_RANGES: { value: HealthRange; labelKey: string }[] = [
  { value: 'LastHour', labelKey: 'd3.controlCenter.alerts.health.ranges.LastHour' },
  { value: 'Last24Hours', labelKey: 'd3.controlCenter.alerts.health.ranges.Last24Hours' },
  { value: 'Last7Days', labelKey: 'd3.controlCenter.alerts.health.ranges.Last7Days' },
];

export const HEALTH_PLATFORMS: { value: HealthPlatform; labelKey: string }[] = [
  { value: null, labelKey: 'd3.controlCenter.alerts.health.platforms.all' },
  { value: 'android', labelKey: 'd3.controlCenter.platforms.Android' },
  { value: 'ios', labelKey: 'd3.controlCenter.platforms.Ios' },
];

/** Health / settings / ping payloads are read generically (see health-view.util.ts). */
export type JsonObject = Record<string, unknown>;

// ── Normalization ─────────────────────────────────────────────

function pick(row: JsonObject, ...keys: string[]): unknown {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function enumValue<T extends string>(value: unknown, names: readonly T[], byNumber: Record<number, T>): T | null {
  if (typeof value === 'number') return byNumber[value] ?? null;
  if (typeof value === 'string') {
    if (/^\d+$/.test(value)) return byNumber[Number(value)] ?? null;
    return names.find(n => n.toLowerCase() === value.toLowerCase()) ?? null;
  }
  return null;
}

/** "2026-11-29T10:00:00" without an offset is UTC on the server — never read it as browser time. */
export function asUtc(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  return /(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
}

function parseDetails(value: unknown): unknown {
  if (typeof value !== 'string') return value ?? null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch { /* not JSON — keep the text */ }
  }
  return value;
}

export function normalizeOpsAlert(row: JsonObject, index: number): OpsAlert {
  const severity = pick(row, 'severity');
  const status = pick(row, 'status', 'deliveryStatus');
  const operation = pick(row, 'operation', 'action', 'kind');
  const attempts = Number(pick(row, 'attempts', 'attemptCount', 'attemptsCount') ?? 0);
  return {
    id: text(pick(row, 'id', 'alertId')) || `row-${index}`,
    severity: enumValue(severity, OPS_ALERT_SEVERITIES, SEVERITY_BY_NUMBER),
    severityRaw: text(severity),
    title: text(pick(row, 'title', 'subject')),
    message: text(pick(row, 'message', 'body')),
    eventType: text(pick(row, 'eventType', 'type')),
    project: text(pick(row, 'project', 'projectKey', 'projectName')),
    operation: enumValue(operation, ['Open', 'Resolve'] as const, OPERATION_BY_NUMBER),
    operationRaw: text(operation),
    status: enumValue(status, OPS_ALERT_STATUSES, STATUS_BY_NUMBER),
    statusRaw: text(status),
    attempts: Number.isFinite(attempts) ? attempts : 0,
    lastError: text(pick(row, 'lastError', 'error')) || null,
    createdAtUtc: asUtc(pick(row, 'createdAtUtc', 'createdAt')),
    sentAtUtc: asUtc(pick(row, 'sentAtUtc', 'sentAt')),
    externalUrl: text(pick(row, 'externalUrl')) || null,
    externalCode: text(pick(row, 'externalCode')) || null,
    details: parseDetails(pick(row, 'details', 'detailsJson', 'payload')),
    raw: row,
  };
}

/** The list endpoint returns an array; tolerate `{ items: [...] }` too. */
export function unwrapList(body: unknown): JsonObject[] {
  if (Array.isArray(body)) return body as JsonObject[];
  const obj = (body ?? {}) as JsonObject;
  for (const key of ['items', 'data', 'alerts', 'results']) {
    if (Array.isArray(obj[key])) return obj[key] as JsonObject[];
  }
  return [];
}
