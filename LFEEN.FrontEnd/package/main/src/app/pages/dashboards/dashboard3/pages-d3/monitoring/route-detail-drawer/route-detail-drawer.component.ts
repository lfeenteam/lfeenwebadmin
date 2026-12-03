import {
  Component, DestroyRef, EventEmitter, HostListener, Input, OnChanges, Output, SimpleChanges, inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { A11yModule } from '@angular/cdk/a11y';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { MonitoringService } from '../../../services/monitoring.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  EMPTY_STATS, MonitoringLoadError, MonitoringRouteDetail, MonitoringRouteKey, MonitoringSeriesPoint,
  MANY_SQL_COMMANDS, classifyError, errorCount, fillHourlySeries, isDbBound, p95Level, slowCause, statusLevel,
} from '../monitoring.model';
import { fmtDecimal, fmtInt, fmtMs, fmtPercent, fmtRiyadhDateTime } from '../monitoring-format';
import { MonitoringChartComponent } from '../monitoring-chart/monitoring-chart.component';

/** One API's numbers, its hourly chart and its latest slow requests (TAS-2944). */
@Component({
  selector: 'app-monitoring-route-drawer',
  standalone: true,
  imports: [CommonModule, A11yModule, MatTooltipModule, TablerIconsModule, TranslateModule, MonitoringChartComponent],
  templateUrl: './route-detail-drawer.component.html',
  styleUrl: './route-detail-drawer.component.scss',
})
export class RouteDetailDrawerComponent implements OnChanges {
  private destroyRef = inject(DestroyRef);
  private service = inject(MonitoringService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);

  @Input() target: MonitoringRouteKey | null = null;
  @Input() hours = 24;
  /** Label of the app (already translated by the page). */
  @Input() areaLabel = '';
  @Output() closed = new EventEmitter<void>();
  /** The flag was switched off while the drawer was open. */
  @Output() disabled = new EventEmitter<void>();

  detail: MonitoringRouteDetail | null = null;
  points: MonitoringSeriesPoint[] = [];
  loading = false;
  loadError: MonitoringLoadError | null = null;
  errorDetail: string | null = null;

  lang = this.translate.currentLang || 'ar';
  private sub?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(e => (this.lang = e.lang));
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['target'] || changes['hours']) {
      if (this.target) this.load();
      else this.reset();
    }
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    const target = this.target;
    if (!target) return;
    this.sub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.sub = this.service.routeDetail(target, this.hours)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          this.detail = {
            total: { ...EMPTY_STATS, ...(res?.total ?? {}) },
            series: res?.series ?? [],
            latestSlowRequests: res?.latestSlowRequests ?? [],
          };
          this.points = fillHourlySeries(this.detail.series);
          this.loading = false;
        },
        error: (err: HttpErrorResponse) => {
          this.loading = false;
          this.detail = null;
          this.loadError = classifyError(err);
          if (this.loadError === 'disabled') {
            this.disabled.emit();
            return;
          }
          if (this.loadError === 'generic') this.errorDetail = transportErrorMessage(err, this.translate);
        },
      });
  }

  private reset(): void {
    this.sub?.unsubscribe();
    this.detail = null;
    this.points = [];
    this.loading = false;
    this.loadError = null;
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (!this.target) return;
    this.closed.emit();
  }

  get hasTraffic(): boolean {
    return !!this.detail && (this.detail.total.requests ?? 0) > 0;
  }

  copy(traceId: string | null | undefined, event?: Event): void {
    event?.stopPropagation();
    if (!traceId || !navigator.clipboard) return;
    navigator.clipboard.writeText(traceId).then(
      () => this.toastr.success(this.translate.instant('d3.monitoring.copied')),
      () => { /* clipboard blocked */ },
    );
  }

  /**
   * One line on why this API is slow, from its averages: the database (most of the time in
   * SQL, and a likely N+1 when it runs many queries per request) or the code / an outside service.
   * Nothing when it is fast.
   */
  get diagnosis(): { key: string; params: Record<string, string> } | null {
    const t = this.detail?.total;
    if (!t || !t.requests || p95Level(t.p95Ms) === 'good') return null;
    const params = { sql: this.ms(t.avgSqlMs), avg: this.ms(t.avgMs), count: this.dec(t.avgSqlCommands) };
    if (slowCause(t) === 'db') {
      return { key: (t.avgSqlCommands ?? 0) >= MANY_SQL_COMMANDS ? 'd3.monitoring.drawer.diagDbN1' : 'd3.monitoring.drawer.diagDb', params };
    }
    return { key: 'd3.monitoring.drawer.diagCode', params };
  }

  sqlShare(r: { sqlMs: number; durationMs: number }): number {
    return r.durationMs > 0 ? Math.min(100, ((r.sqlMs ?? 0) / r.durationMs) * 100) : 0;
  }

  // ── Formatting ──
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
