import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getCompactVisiblePages } from 'src/app/utils/pagination.util';
import { MonitoringService } from '../../services/monitoring.service';
import { transportErrorMessage } from '../../utils/transport-error.util';
import {
  DEFAULT_HOURS, MONITORING_AREAS, MONITORING_HOURS, MonitoringAreaStats, MonitoringLoadError, MonitoringOverview,
  MonitoringRoute, MonitoringRouteKey, MonitoringRoutesResponse, MonitoringSeriesPoint, MonitoringSlowRequest,
  MonitoringSlowRequestsPage, MonitoringSort, MonitoringStats, ROUTES_LIMIT, SEARCH_MAX_LENGTH, SLOW_PAGE_SIZE,
  HealthLevel, LatencyLevel, MANY_SQL_COMMANDS, P95_WARN_MS,
  classifyError, errorCount, fillHourlySeries, healthOf, isDbBound, latencyPos, p95Level, routeKeyOf, statsForArea, statusLevel,
} from './monitoring.model';
import { fmtDecimal, fmtInt, fmtMs, fmtPercent, fmtRiyadhDateTime, fmtRiyadhTime } from './monitoring-format';
import { MonitoringChartComponent } from './monitoring-chart/monitoring-chart.component';
import { RouteDetailDrawerComponent } from './route-detail-drawer/route-detail-drawer.component';
import { CopyService } from '../../services/copy.service';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { ScrollHintDirective } from '../../directives/scroll-hint.directive';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

type Phase = 'checking' | 'disabled' | 'ready' | 'statusError';
type Tab = 'routes' | 'slow';

/** A part of the screen with its own load / error (overview, routes, slow requests). */
interface Part<T> {
  data: T | null;
  loading: boolean;
  error: MonitoringLoadError | null;
  detail: string | null;
  sub?: Subscription;
}

function part<T>(): Part<T> {
  return { data: null, loading: false, error: null, detail: null };
}

/** One line of the "Needs your attention" card. */
interface AttentionItem {
  level: 'bad' | 'warn';
  titleKey: string;
  descKey: string;
  params: Record<string, string>;
  /** When set, the title / description key is a plural object (appPlural) picked by this count. */
  titleCount?: number;
  descCount?: number;
  /** Filter the page to this app, or open the slow-requests tab. */
  area?: string;
  slowTab?: boolean;
}

const SPARK_W = 120;
const SPARK_H = 36;

/** Table columns that sort on the server (all descending). */
const SORT_COLUMNS: MonitoringSort[] = ['requests', 'p95', 'avg', 'max', 'errors', 'slow', 'sql'];

/**
 * Performance monitoring (TAS-2944, API TAS-2941): requests, errors and latency of every
 * API in every Lfeen app. Shown only while the backend's Monitoring:Enabled flag is on —
 * the screen asks /status first, and any 404 MONITORING_DISABLED later turns it to "off".
 */
@Component({
  selector: 'app-monitoring',
  standalone: true,
  imports: [
    CommonModule, TablerIconsModule, TranslateModule, MatTooltipModule,
    DashboardEmptyComponent, DashboardLoadingComponent, MonitoringChartComponent, RouteDetailDrawerComponent,
    AppPluralPipe, ScrollHintDirective, RovingFocusDirective,
  ],
  templateUrl: './monitoring.component.html',
  styleUrls: ['./monitoring.component.scss'],
})
export class MonitoringComponent implements OnInit {
  private readonly copier = inject(CopyService);
  private destroyRef = inject(DestroyRef);
  private service = inject(MonitoringService);
  private translate = inject(TranslateService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  /** The tab/page last read from or written to the URL — skips the echo of our own writes. */
  private urlKey = '';

  readonly hoursOptions = MONITORING_HOURS;
  readonly areas = MONITORING_AREAS;
  readonly sorts = SORT_COLUMNS;
  readonly searchMax = SEARCH_MAX_LENGTH;

  phase: Phase = 'checking';
  statusDetail: string | null = null;
  statusForbidden = false;

  // Filters
  hours: number = DEFAULT_HOURS;
  /** '' = every app. */
  area = '';
  tab: Tab = 'routes';

  overview: Part<MonitoringOverview> = part();
  points: MonitoringSeriesPoint[] = [];
  /** When the overview last came back (shown in Riyadh time). */
  updatedAt: string | null = null;
  sparkLine = '';
  sparkArea = '';
  readonly sparkW = SPARK_W;
  readonly sparkH = SPARK_H;

  routes: Part<MonitoringRoutesResponse> = part();
  sort: MonitoringSort = 'p95';
  routeSearch = '';

  slow: Part<MonitoringSlowRequestsPage> = part();
  slowSearch = '';
  slowPage = 1;

  /** The API open in the drawer. */
  selected: MonitoringRouteKey | null = null;

  lang = this.translate.currentLang || 'ar';

  private routeSearch$ = new Subject<string>();
  private slowSearch$ = new Subject<string>();
  private statusSub?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(e => (this.lang = e.lang));

    this.routeSearch$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadRoutes());
    this.slowSearch$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.slowPage = 1; this.loadSlow(); });
  }

  ngOnInit(): void {
    // BUG-3952: the tab and the slow-requests page live in the URL. Followed (not read once)
    // since the side menu reuses this page when only the query changes. Runs before the
    // status check so the first load already uses them.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.applyUrl(q));
    this.checkStatus();
  }

  private applyUrl(q: ParamMap): void {
    const tab: Tab = q.get('tab') === 'slow' ? 'slow' : 'routes';
    const n = Number(q.get('page'));
    const page = tab === 'slow' && Number.isInteger(n) && n >= 1 ? n : 1;
    const key = this.keyOf(tab, page);
    if (key === this.urlKey) return;
    this.urlKey = key;
    this.tab = tab;
    this.slowPage = page;
    if (this.phase === 'ready') this.loadTables();
  }

  private keyOf(tab: Tab, page: number): string {
    return tab === 'slow' ? `slow:${page}` : 'routes';
  }

  /** Writes the open tab (and the slow page) to the URL — defaults stay out of it. */
  private syncUrl(): void {
    const slow = this.tab === 'slow';
    this.urlKey = this.keyOf(this.tab, this.slowPage);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: slow ? 'slow' : null, page: slow && this.slowPage > 1 ? this.slowPage : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // ── Flag ────────────────────────────────────────────────────────────────

  checkStatus(): void {
    this.statusSub?.unsubscribe();
    this.phase = 'checking';
    this.statusDetail = null;
    this.statusSub = this.service.status()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          if (res?.enabled) {
            this.phase = 'ready';
            this.loadAll();
          } else {
            this.setDisabled();
          }
        },
        error: (err: HttpErrorResponse) => {
          this.phase = 'statusError';
          this.statusForbidden = err?.status === 403;
          this.statusDetail = this.statusForbidden ? null : transportErrorMessage(err, this.translate);
        },
      });
  }

  /** The flag is off (from the start, or switched off while the page is open). */
  setDisabled(): void {
    this.phase = 'disabled';
    this.selected = null;
    for (const p of [this.overview, this.routes, this.slow]) {
      p.sub?.unsubscribe();
      p.loading = false;
    }
  }

  goHome(): void {
    this.router.navigateByUrl('/');
  }

  // ── Filters ─────────────────────────────────────────────────────────────

  setHours(h: number): void {
    if (h === this.hours) return;
    this.hours = h;
    this.loadAll();
  }

  setArea(area: string): void {
    if (area === this.area) return;
    this.area = area;
    // The overview is for every app (it has no area filter) — only the tables reload.
    this.slowPage = 1;
    this.loadTables();
  }

  setTab(tab: Tab): void {
    if (tab === this.tab) return;
    this.tab = tab;
    this.syncUrl();
    const p = tab === 'routes' ? this.routes : this.slow;
    if (!p.data && !p.loading) this.loadActiveTab();
  }

  setSort(sort: MonitoringSort): void {
    if (sort === this.sort) return;
    this.sort = sort;
    this.loadRoutes();
  }

  onRouteSearch(value: string): void {
    this.routeSearch = value.slice(0, SEARCH_MAX_LENGTH);
    this.routeSearch$.next(this.routeSearch.trim());
  }

  onSlowSearch(value: string): void {
    this.slowSearch = value.slice(0, SEARCH_MAX_LENGTH);
    this.slowSearch$.next(this.slowSearch.trim());
  }

  clearRouteSearch(): void {
    this.onRouteSearch('');
  }

  clearSlowSearch(): void {
    this.onSlowSearch('');
  }

  /** After a 400 MONITORING_FILTER_INVALID: back to the defaults. */
  resetFilters(): void {
    this.hours = DEFAULT_HOURS;
    this.area = '';
    this.sort = 'p95';
    this.routeSearch = '';
    this.slowSearch = '';
    this.slowPage = 1;
    this.routeSearch$.next('');
    this.slowSearch$.next('');
    this.loadAll();
  }

  // ── Loading ─────────────────────────────────────────────────────────────

  refresh(): void {
    if (this.phase !== 'ready') { this.checkStatus(); return; }
    this.loadAll();
  }

  private loadAll(): void {
    this.loadOverview();
    this.loadTables();
  }

  /** The open tab loads now; the other one is dropped and reloads when opened. */
  private loadTables(): void {
    const other = this.tab === 'routes' ? this.slow : this.routes;
    other.sub?.unsubscribe();
    other.data = null;
    other.loading = false;
    other.error = null;
    this.loadActiveTab();
  }

  private loadActiveTab(): void {
    if (this.tab === 'routes') this.loadRoutes();
    else this.loadSlow();
  }

  loadOverview(): void {
    const p = this.overview;
    this.start(p);
    p.sub = this.service.overview(this.hours)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          p.data = {
            ...res,
            areas: res?.areas ?? [],
            series: res?.series ?? [],
          } as MonitoringOverview;
          this.points = fillHourlySeries(p.data.series, p.data.fromUtc, p.data.toUtc);
          this.buildSpark();
          this.updatedAt = new Date().toISOString();
          p.loading = false;
        },
        error: err => this.fail(p, err),
      });
  }

  loadRoutes(): void {
    const p = this.routes;
    this.start(p);
    p.sub = this.service.routes({
      hours: this.hours, area: this.area, sort: this.sort, search: this.routeSearch, limit: ROUTES_LIMIT,
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          p.data = { sort: res?.sort ?? this.sort, totalRoutes: res?.totalRoutes ?? 0, items: res?.items ?? [] };
          p.loading = false;
        },
        error: err => this.fail(p, err),
      });
  }

  loadSlow(): void {
    // Every slow-page change (pager, search, filters, past-the-end fix) goes through here.
    if (this.tab === 'slow') this.syncUrl();
    const p = this.slow;
    this.start(p);
    p.sub = this.service.slowRequests({
      hours: this.hours, area: this.area, search: this.slowSearch, pageNumber: this.slowPage, pageSize: SLOW_PAGE_SIZE,
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          p.data = {
            pageNumber: res?.pageNumber ?? this.slowPage,
            pageSize: res?.pageSize ?? SLOW_PAGE_SIZE,
            totalCount: res?.totalCount ?? 0,
            totalPages: res?.totalPages ?? 0,
            hasNextPage: !!res?.hasNextPage,
            hasPreviousPage: !!res?.hasPreviousPage,
            items: res?.items ?? [],
          };
          // A page past the end (rows aged out of the period): go to the last one.
          if (!p.data.items.length && p.data.totalPages > 0 && this.slowPage > p.data.totalPages) {
            this.slowPage = p.data.totalPages;
            this.loadSlow();
            return;
          }
          p.loading = false;
        },
        error: err => this.fail(p, err),
      });
  }

  private start<T>(p: Part<T>): void {
    p.sub?.unsubscribe();
    p.loading = true;
    p.error = null;
    p.detail = null;
  }

  private fail<T>(p: Part<T>, err: HttpErrorResponse): void {
    p.loading = false;
    p.data = null;
    p.error = classifyError(err);
    if (p.error === 'disabled') { this.setDisabled(); return; }
    if (p.error === 'filter') p.detail = err?.error?.message ?? null;
    if (p.error === 'generic') p.detail = transportErrorMessage(err, this.translate);
  }

  /** The requests sparkline of the first card, from the hourly points. */
  private buildSpark(): void {
    const values = this.points.map(p => p.requests ?? 0);
    if (values.length < 2) { this.sparkLine = ''; this.sparkArea = ''; return; }
    const max = Math.max(1, ...values);
    const xy = values.map((v, i) => [
      ((i / (values.length - 1)) * SPARK_W).toFixed(1),
      (SPARK_H - 2 - (v / max) * (SPARK_H - 6)).toFixed(1),
    ]);
    this.sparkLine = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
    this.sparkArea = `M0 ${SPARK_H}` + xy.map(([x, y]) => `L${x} ${y}`).join('') + `L${SPARK_W} ${SPARK_H}Z`;
  }

  // ── Pager ───────────────────────────────────────────────────────────────

  get pages(): (number | '...')[] {
    const total = this.slow.data?.totalPages ?? 0;
    return total > 1 ? getCompactVisiblePages(this.slowPage, total) : [];
  }

  goToPage(page: number | '...'): void {
    if (page === '...' || page === this.slowPage || this.slow.loading) return;
    const total = this.slow.data?.totalPages ?? 1;
    if (page < 1 || page > total) return;
    this.slowPage = page;
    this.loadSlow();
  }

  // ── View helpers ────────────────────────────────────────────────────────

  /** Cards: the chosen app's row of the overview, or the totals. */
  get stats(): MonitoringStats {
    return statsForArea(this.overview.data, this.area || null);
  }

  /** Apps with traffic, in the API's area order. */
  get areaRows(): MonitoringAreaStats[] {
    const rows = this.overview.data?.areas ?? [];
    const order = (a: string) => {
      const i = (MONITORING_AREAS as readonly string[]).indexOf(a);
      return i < 0 ? 99 : i;
    };
    return rows.filter(r => (r.requests ?? 0) > 0).sort((a, b) => order(a.area) - order(b.area));
  }

  /** No measurement in the period yet (for the chosen app). */
  get isEmpty(): boolean {
    return !!this.overview.data && !this.overview.loading && (this.stats.requests ?? 0) === 0;
  }

  get hasSeries(): boolean {
    return this.points.some(p => (p.requests ?? 0) > 0);
  }

  get health(): HealthLevel {
    return healthOf(this.stats);
  }

  /** "Medium" / "high" next to the p95 and error-rate cards. */
  get p95State(): LatencyLevel {
    return p95Level(this.stats.p95Ms);
  }

  get errorLevel(): LatencyLevel {
    const s = this.stats;
    if (!s.requests) return 'good';
    const server = (s.errors5xx ?? 0) / s.requests;
    if (server >= 0.01) return 'bad';
    return errorCount(s) > 0 ? 'warn' : 'good';
  }

  /** 5xx / 4xx share of the errors bar (%). */
  get errorSplit(): { server: number; client: number } {
    const total = errorCount(this.stats);
    if (!total) return { server: 0, client: 0 };
    const server = Math.round(((this.stats.errors5xx ?? 0) / total) * 100);
    return { server, client: 100 - server };
  }

  get p95Pos(): number {
    return latencyPos(this.stats.p95Ms);
  }

  /** Slow requests as a percentage of all requests (already ×100). */
  get slowPercent(): number {
    const s = this.stats;
    return s.requests ? ((s.slowRequests ?? 0) / s.requests) * 100 : 0;
  }

  /** Requests share of one app among all apps (%). */
  share(a: MonitoringAreaStats): number {
    const total = this.overview.data?.total?.requests ?? 0;
    return total ? Math.max(2, ((a.requests ?? 0) / total) * 100) : 0;
  }

  /** Apps with no traffic in the period, named in one line under the list. */
  get quietAreas(): string {
    const busy = new Set(this.areaRows.map(a => a.area));
    return MONITORING_AREAS.filter(a => !busy.has(a) && a !== 'Other').map(a => this.areaLabel(a)).join(this.lang === 'en' ? ', ' : '، ');
  }

  /** What deserves a look, worst first, from the overview alone. */
  get attention(): AttentionItem[] {
    const items: AttentionItem[] = [];
    const rows = this.area ? this.areaRows.filter(a => a.area === this.area) : this.areaRows;
    for (const a of [...rows].sort((x, y) => (y.p95Ms ?? 0) - (x.p95Ms ?? 0))) {
      if ((a.p95Ms ?? 0) > P95_WARN_MS) {
        items.push({
          level: 'bad', titleKey: 'd3.monitoring.attention.areaSlow', descKey: 'd3.monitoring.attention.areaSlowDesc',
          params: { app: this.areaLabel(a.area), p95: this.ms(a.p95Ms) }, descCount: a.slowRequests ?? 0, area: a.area,
        });
      }
    }
    for (const a of [...rows].sort((x, y) => (y.errors5xx ?? 0) - (x.errors5xx ?? 0))) {
      if ((a.errors5xx ?? 0) > 0) {
        items.push({
          level: 'bad', titleKey: 'd3.monitoring.attention.areaErrors', descKey: 'd3.monitoring.attention.areaErrorsDesc',
          params: { app: this.areaLabel(a.area), rate: this.pct(a.errorRatePercent) }, titleCount: a.errors5xx ?? 0, area: a.area,
        });
      }
    }
    const slow = this.stats.slowRequests ?? 0;
    if (slow > 0) {
      items.push({
        level: 'warn', titleKey: 'd3.monitoring.attention.slow', descKey: 'd3.monitoring.attention.slowDesc',
        params: { max: this.ms(this.stats.maxMs) }, titleCount: slow, slowTab: true,
      });
    }
    return items.slice(0, 4);
  }

  act(item: AttentionItem): void {
    if (item.slowTab) { this.setTab('slow'); this.scrollToTables(); return; }
    if (item.area) {
      // Set everything first, then load the routes once.
      this.sort = item.titleKey.endsWith('areaErrors') ? 'errors' : 'p95';
      this.tab = 'routes';
      this.area = item.area;
      this.slowPage = 1;
      this.syncUrl();
      this.loadTables();
      this.scrollToTables();
    }
  }

  openSlowLog(): void {
    this.setTab('slow');
    this.scrollToTables();
  }

  private scrollToTables(): void {
    setTimeout(() => document.getElementById('mon-tables')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** p50 → p95 band and the slowest request on the latency scale, for one API row. */
  band(r: MonitoringRoute): { left: number; width: number; max: number; level: LatencyLevel } {
    const a = latencyPos(r.p50Ms);
    const b = latencyPos(r.p95Ms);
    return { left: a, width: Math.max(1.5, b - a), max: latencyPos(r.maxMs), level: p95Level(r.p95Ms) };
  }

  /** SQL time as a share of the request's duration (%). */
  sqlShare(r: MonitoringSlowRequest): number {
    return r.durationMs > 0 ? Math.min(100, ((r.sqlMs ?? 0) / r.durationMs) * 100) : 0;
  }

  manySql(r: MonitoringRoute): boolean {
    return (r.avgSqlCommands ?? 0) >= MANY_SQL_COMMANDS;
  }

  updatedTime(): string {
    return this.updatedAt ? fmtRiyadhTime(this.updatedAt, this.lang) : '';
  }

  areaLabel(area: string | null | undefined): string {
    if (!area) return this.translate.instant('d3.monitoring.areas.all');
    const key = `d3.monitoring.areas.${area}`;
    const label = this.translate.instant(key);
    return label === key ? area : label;
  }

  open(row: MonitoringRoute | MonitoringSlowRequest): void {
    if (!row.method || !row.route || !row.area) return;
    this.selected = { area: row.area, method: row.method, route: row.route };
  }

  isSelected(row: MonitoringRoute): boolean {
    return !!this.selected && routeKeyOf(this.selected) === routeKeyOf(row);
  }

  copy(traceId: string | null | undefined, event?: Event): void {
    event?.stopPropagation();
    this.copier.copy(traceId, { successKey: 'd3.monitoring.copied' });
  }

  trackRoute = (_: number, r: MonitoringRoute) => routeKeyOf(r);

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  int(n: number | null | undefined): string { return fmtInt(n, this.lang); }
  dec(n: number | null | undefined): string { return fmtDecimal(n, this.lang); }
  ms(n: number | null | undefined): string { return fmtMs(n, this.lang); }
  pct(n: number | null | undefined): string { return fmtPercent(n, this.lang); }
  time(utc: string | null | undefined): string { return fmtRiyadhDateTime(utc, this.lang, true); }
  level = p95Level;
  statusLevel = statusLevel;
  dbBound = isDbBound;
  errors = errorCount;
}
