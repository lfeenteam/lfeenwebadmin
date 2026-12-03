// GET /api/admin/monitoring/* (TAS-2941 backend, TAS-2944 screen) — see the frontend guide on the task.
// Every time is UTC; the screen shows it in Riyadh time.

import { HttpErrorResponse } from '@angular/common/http';

export const MONITORING_AREAS = ['Host', 'Client', 'Service', 'Admin', 'Partner', 'Integration', 'Other'] as const;
export type MonitoringArea = (typeof MONITORING_AREAS)[number];

export const MONITORING_SORTS = ['p95', 'avg', 'max', 'requests', 'errors', 'slow', 'sql'] as const;
export type MonitoringSort = (typeof MONITORING_SORTS)[number];

/** The period choices on screen: 1 hour, 6 hours, 24 hours, 7 days, 14 days. */
export const MONITORING_HOURS = [1, 6, 24, 168, 336] as const;
export type MonitoringHours = (typeof MONITORING_HOURS)[number];
export const DEFAULT_HOURS: MonitoringHours = 24;
/** What the API accepts. */
export const MIN_HOURS = 1;
export const MAX_HOURS = 336;

export const MONITORING_DISABLED = 'MONITORING_DISABLED';
export const MONITORING_FILTER_INVALID = 'MONITORING_FILTER_INVALID';

/** `search` limit on the routes / slow-requests endpoints. */
export const SEARCH_MAX_LENGTH = 100;
export const ROUTES_LIMIT = 50;
export const SLOW_PAGE_SIZE = 20;

/** p95 colour: green under 500ms, amber up to 2000ms, red above. */
export const P95_GOOD_MS = 500;
export const P95_WARN_MS = 2000;
/** A request is "slow" from 2 seconds (the backend's threshold for the slow-requests log). */
export const SLOW_REQUEST_MS = 2000;
/** sqlMs at or above this share of durationMs: the time went to the database. */
export const DB_BOUND_SHARE = 0.6;

/** The counters every level shares: the totals, one app, one API row. */
export interface MonitoringStats {
  requests: number;
  errors4xx: number;
  errors5xx: number;
  /** Already a percentage (0.67 = 0.67%). */
  errorRatePercent: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  slowRequests: number;
  avgSqlCommands: number;
  avgSqlMs: number;
}

export interface MonitoringAreaStats extends MonitoringStats {
  /** "All" on the totals row. */
  area: MonitoringArea | 'All' | string;
}

export interface MonitoringSeriesPoint {
  hourUtc: string;
  requests: number;
  p95Ms: number;
  avgMs?: number;
  errors5xx?: number;
  [extra: string]: unknown;
}

export interface MonitoringOverview {
  hours: number;
  fromUtc: string;
  toUtc: string;
  total: MonitoringAreaStats;
  areas: MonitoringAreaStats[];
  series: MonitoringSeriesPoint[];
}

export interface MonitoringRoute extends MonitoringStats {
  area: MonitoringArea | string;
  method: string;
  route: string;
}

export interface MonitoringRoutesResponse {
  sort: MonitoringSort;
  totalRoutes: number;
  items: MonitoringRoute[];
}

export interface MonitoringSlowRequest {
  id?: string;
  atUtc: string;
  area?: MonitoringArea | string;
  method?: string;
  route?: string;
  statusCode: number;
  durationMs: number;
  sqlCommands: number;
  sqlMs: number;
  traceId: string | null;
  accountId?: string | null;
}

export interface MonitoringRouteDetail {
  total: MonitoringStats;
  series: MonitoringSeriesPoint[];
  /** Up to the 50 latest slow requests of this API. */
  latestSlowRequests: MonitoringSlowRequest[];
}

export interface MonitoringSlowRequestsPage {
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  items: MonitoringSlowRequest[];
}

/** One API: what routes/detail is asked for. */
export interface MonitoringRouteKey {
  area: string;
  method: string;
  route: string;
}

export const EMPTY_STATS: MonitoringStats = {
  requests: 0, errors4xx: 0, errors5xx: 0, errorRatePercent: 0,
  avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0,
  slowRequests: 0, avgSqlCommands: 0, avgSqlMs: 0,
};

// ── Helpers ───────────────────────────────────────────────────────────────

export type LatencyLevel = 'good' | 'warn' | 'bad';

export function p95Level(ms: number | null | undefined): LatencyLevel {
  const v = ms ?? 0;
  if (v < P95_GOOD_MS) return 'good';
  if (v <= P95_WARN_MS) return 'warn';
  return 'bad';
}

export function isMonitoringArea(value: unknown): value is MonitoringArea {
  return typeof value === 'string' && (MONITORING_AREAS as readonly string[]).includes(value);
}

export function isMonitoringSort(value: unknown): value is MonitoringSort {
  return typeof value === 'string' && (MONITORING_SORTS as readonly string[]).includes(value);
}

/** Any number the API would reject (or a typo in the URL) falls back to 24 hours. */
export function clampHours(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < MIN_HOURS || n > MAX_HOURS) return DEFAULT_HOURS;
  return n;
}

/** The counters for the app chosen on screen: its row of `areas`, or the totals for "all apps". */
export function statsForArea(overview: MonitoringOverview | null, area: string | null): MonitoringStats {
  if (!overview) return EMPTY_STATS;
  if (!area) return { ...EMPTY_STATS, ...(overview.total ?? {}) };
  const row = (overview.areas ?? []).find(a => (a.area ?? '').toLowerCase() === area.toLowerCase());
  return { ...EMPTY_STATS, ...(row ?? {}) };
}

/** Errors (4xx + 5xx) of a row. */
export function errorCount(stats: Pick<MonitoringStats, 'errors4xx' | 'errors5xx'>): number {
  return (stats.errors4xx ?? 0) + (stats.errors5xx ?? 0);
}

/** Most of the request's time went to the database. */
export function isDbBound(req: Pick<MonitoringSlowRequest, 'sqlMs' | 'durationMs'>): boolean {
  return (req.durationMs ?? 0) > 0 && (req.sqlMs ?? 0) / req.durationMs >= DB_BOUND_SHARE;
}

export type StatusLevel = 'ok' | 'client' | 'server';

export function statusLevel(code: number | null | undefined): StatusLevel {
  const c = code ?? 0;
  if (c >= 500) return 'server';
  if (c >= 400) return 'client';
  return 'ok';
}

const HOUR_MS = 60 * 60 * 1000;
/** Never draw more than this many hourly points, whatever the reply says (14 days = 336). */
const MAX_POINTS = MAX_HOURS + 1;

/**
 * One point per hour, oldest first. The API may skip hours with no traffic; drawn as is,
 * the line would join two far-apart hours as if the gap had traffic. Missing hours become
 * zero points between the first and the last hour of the period (fromUtc → toUtc when sent).
 */
export function fillHourlySeries(
  series: MonitoringSeriesPoint[] | null | undefined,
  fromUtc?: string | null,
  toUtc?: string | null,
): MonitoringSeriesPoint[] {
  const points = (series ?? [])
    .map(p => ({ p, t: Date.parse(p.hourUtc) }))
    .filter(x => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t);

  const floorHour = (t: number) => Math.floor(t / HOUR_MS) * HOUR_MS;
  const from = fromUtc && Number.isFinite(Date.parse(fromUtc)) ? floorHour(Date.parse(fromUtc)) : null;
  const to = toUtc && Number.isFinite(Date.parse(toUtc)) ? floorHour(Date.parse(toUtc)) : null;

  let start = points.length ? floorHour(points[0].t) : from;
  let end = points.length ? floorHour(points[points.length - 1].t) : to;
  if (from !== null && start !== null) start = Math.min(start, from);
  if (to !== null && end !== null) end = Math.max(end, to);
  if (start === null || end === null || end < start) return points.map(x => x.p);
  // A period longer than the API allows: keep the latest hours only.
  if ((end - start) / HOUR_MS + 1 > MAX_POINTS) start = end - (MAX_POINTS - 1) * HOUR_MS;

  const byHour = new Map<number, MonitoringSeriesPoint>();
  for (const x of points) byHour.set(floorHour(x.t), x.p);

  const out: MonitoringSeriesPoint[] = [];
  for (let t = start; t <= end; t += HOUR_MS) {
    out.push(byHour.get(t) ?? { hourUtc: new Date(t).toISOString(), requests: 0, p95Ms: 0, avgMs: 0, errors5xx: 0 });
  }
  return out;
}

/** The API's own error code from a failed call (errorCode or code). */
export function apiErrorCode(err: HttpErrorResponse | null | undefined): string | null {
  const body = err?.error;
  if (!body || typeof body !== 'object') return null;
  return (body.errorCode ?? body.code ?? null) as string | null;
}

/** Why a part of the screen couldn't load. */
export type MonitoringLoadError = 'disabled' | 'filter' | 'forbidden' | 'generic';

export function classifyError(err: HttpErrorResponse | null | undefined): MonitoringLoadError {
  const code = apiErrorCode(err);
  if (err?.status === 404 && code === MONITORING_DISABLED) return 'disabled';
  if (err?.status === 400 && code === MONITORING_FILTER_INVALID) return 'filter';
  if (err?.status === 403) return 'forbidden';
  return 'generic';
}

/**
 * Where a duration sits on the latency scale, 0–100 (%). Logarithmic from 10 ms to 10 s,
 * so 25 ms and 6 s both stay readable on one bar. 500 ms ≈ 56.6%, 2 s ≈ 76.7%.
 */
export function latencyPos(ms: number | null | undefined): number {
  const v = Math.max(ms ?? 0, 10);
  return Math.max(0, Math.min(100, ((Math.log10(v) - 1) / 3) * 100));
}

export type HealthLevel = 'healthy' | 'attention' | 'critical';

/**
 * One word for the whole period: critical when p95 is past 2 s or server errors reach 1% of
 * requests; attention when p95 is past 500 ms or there is any 5xx or slow request.
 */
export function healthOf(s: MonitoringStats): HealthLevel {
  const requests = s.requests ?? 0;
  if (!requests) return 'healthy';
  const serverRate = (s.errors5xx ?? 0) / requests;
  if ((s.p95Ms ?? 0) > P95_WARN_MS || serverRate >= 0.01) return 'critical';
  if ((s.p95Ms ?? 0) >= P95_GOOD_MS || (s.errors5xx ?? 0) > 0 || (s.slowRequests ?? 0) > 0) return 'attention';
  return 'healthy';
}

/** What a slow API's time went to, from its averages. */
export type SlowCause = 'db' | 'code';

export function slowCause(s: Pick<MonitoringStats, 'avgMs' | 'avgSqlMs'>): SlowCause {
  return (s.avgMs ?? 0) > 0 && (s.avgSqlMs ?? 0) / s.avgMs >= DB_BOUND_SHARE ? 'db' : 'code';
}

/** From this many SQL commands per request an API likely queries in a loop (N+1). */
export const MANY_SQL_COMMANDS = 25;

/** Same row identity the drawer and the table use. */
export function routeKeyOf(r: MonitoringRouteKey): string {
  return `${r.area}|${r.method}|${r.route}`;
}
