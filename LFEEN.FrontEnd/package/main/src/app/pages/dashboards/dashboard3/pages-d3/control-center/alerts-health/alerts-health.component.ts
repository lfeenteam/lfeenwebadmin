import { Component, DestroyRef, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, debounceTime, filter } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../services/login/login.service';
import { OfferConfirmDialogComponent, OfferConfirmDialogData } from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { parseControlCenterError } from '../interfaces/control-center-error.util';
import { APP_RUNTIME_PERMISSIONS, hasAppRuntimePermission } from '../interfaces/control-center-permissions';
import { formatRiyadh } from '../interfaces/riyadh-time.util';
import { HealthEntry, HealthMetric, HealthView, fieldLabel, isAlreadyPercent, readHealth, sparklinePath } from '../interfaces/health-view.util';
import {
  HEALTH_APPS, HEALTH_PLATFORMS, HEALTH_RANGES, HealthApp, HealthPlatform, HealthRange, OPS_ALERT_DEFAULT_TAKE,
  OPS_ALERT_SEVERITIES, OPS_ALERT_STATUSES, OPS_ALERT_TAKE_OPTIONS, OpsAlert, OpsAlertFilter, OpsAlertSeverity, OpsAlertStatus,
} from '../interfaces/ops-alerts.model';
import { ControlCenterService } from '../services/control-center.service';
import { AlertDetailsDrawerComponent } from './alert-details-drawer/alert-details-drawer.component';
import { HealthSettingsComponent } from './health-settings/health-settings.component';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

interface HealthCard {
  app: HealthApp;
  labelKey: string;
  loading: boolean;
  error: string | null;
  view: HealthView | null;
  request?: Subscription;
}

/**
 * «Alerts & app health» tab: app-health cards (GET insights/health per app), the latest ops
 * alerts (GET alerts, shown in the API's order — never re-sorted here), a details drawer,
 * and — for AppRuntime.ManageAlerts holders only — threshold settings and a test alert.
 */
@Component({
  selector: 'app-control-center-alerts',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, AppPluralPipe, DashboardEmptyComponent, DashboardLoadingComponent, AlertDetailsDrawerComponent, HealthSettingsComponent],
  templateUrl: './alerts-health.component.html',
  styleUrl: './alerts-health.component.scss'
})
export class AlertsHealthComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private login = inject(LoginService);
  private service = inject(ControlCenterService);

  /** Thresholds form — rendered for AppRuntime.ManageAlerts holders only. */
  @ViewChild(HealthSettingsComponent) private healthSettings?: HealthSettingsComponent;

  currentLang = this.translate.currentLang || 'ar';

  /** Unsaved threshold edits, so the page can ask before dropping them (BUG-4245). */
  hasUnsavedChanges(): boolean {
    return this.healthSettings?.hasUnsavedChanges() ?? false;
  }

  readonly severities = OPS_ALERT_SEVERITIES;
  readonly statuses = OPS_ALERT_STATUSES;
  readonly takeOptions = OPS_ALERT_TAKE_OPTIONS;
  readonly ranges = HEALTH_RANGES;
  readonly platforms = HEALTH_PLATFORMS;

  // ── Alerts ──
  filter: OpsAlertFilter = { status: null, minSeverity: null, eventType: '', project: '', take: OPS_ALERT_DEFAULT_TAKE };
  alerts: OpsAlert[] = [];
  alertsLoading = false;
  alertsError: string | null = null;
  /** Distinct values seen so far — suggestions for the free-text filters. */
  knownEventTypes: string[] = [];
  knownProjects: string[] = [];
  selected: OpsAlert | null = null;
  private alertsRequest?: Subscription;
  private textFilter$ = new Subject<void>();

  // ── Health ──
  range: HealthRange = 'Last24Hours';
  platform: HealthPlatform = null;
  readonly healthCards: HealthCard[] = HEALTH_APPS.map(a => ({ app: a.value, labelKey: a.labelKey, loading: false, error: null, view: null }));

  // ── Delivery channel / test alert ──
  pinging = false;
  pingResult: { ok: boolean; message: string } | null = null;
  sendingTest = false;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
    // Typing in «type» / «project» waits for a pause before hitting the API.
    this.textFilter$
      .pipe(debounceTime(400), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadAlerts());
    this.destroyRef.onDestroy(() => {
      this.alertsRequest?.unsubscribe();
      this.healthCards.forEach(c => c.request?.unsubscribe());
    });
  }

  ngOnInit(): void {
    this.loadAlerts();
    this.loadHealth();
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get canManage(): boolean {
    return hasAppRuntimePermission(this.login, APP_RUNTIME_PERMISSIONS.manageAlerts);
  }

  fmt(value: number, digits = 0): string {
    return formatLocalizedNumber(Number(value.toFixed(digits)), this.currentLang);
  }

  time(utc: string | null): string {
    return utc ? formatRiyadh(utc, this.currentLang) : '—';
  }

  // ── Alerts list ─────────────────────────────────────────────

  loadAlerts(): void {
    this.alertsRequest?.unsubscribe();
    this.alertsLoading = true;
    this.alertsError = null;
    this.alertsRequest = this.service.getAlerts(this.filter).subscribe({
      next: rows => {
        this.alerts = rows;
        this.alertsLoading = false;
        this.rememberValues(rows);
        // Keep the drawer in sync when the open alert is still listed.
        if (this.selected) this.selected = rows.find(r => r.id === this.selected!.id) ?? this.selected;
      },
      error: err => {
        this.alerts = [];
        this.alertsLoading = false;
        this.alertsError = parseControlCenterError(err, this.translate).message;
      },
    });
  }

  private rememberValues(rows: OpsAlert[]): void {
    const merge = (known: string[], values: string[]) =>
      [...new Set([...known, ...values.filter(Boolean)])].sort((a, b) => a.localeCompare(b));
    this.knownEventTypes = merge(this.knownEventTypes, rows.map(r => r.eventType));
    this.knownProjects = merge(this.knownProjects, rows.map(r => r.project));
  }

  setStatus(value: OpsAlertStatus | null): void {
    this.filter = { ...this.filter, status: value };
    this.loadAlerts();
  }

  setMinSeverity(value: OpsAlertSeverity | null): void {
    this.filter = { ...this.filter, minSeverity: value };
    this.loadAlerts();
  }

  setTake(value: number): void {
    this.filter = { ...this.filter, take: Number(value) };
    this.loadAlerts();
  }

  onTextFilter(): void {
    this.textFilter$.next();
  }

  get hasActiveFilters(): boolean {
    const f = this.filter;
    return !!(f.status || f.minSeverity || f.eventType.trim() || f.project.trim() || f.take !== OPS_ALERT_DEFAULT_TAKE);
  }

  clearFilters(): void {
    this.filter = { status: null, minSeverity: null, eventType: '', project: '', take: OPS_ALERT_DEFAULT_TAKE };
    this.loadAlerts();
  }

  severityLabel(a: OpsAlert): string {
    return a.severity ? this.translate.instant(`d3.controlCenter.alerts.severity.${a.severity}`) : a.severityRaw || '—';
  }

  statusLabel(a: OpsAlert): string {
    return a.status ? this.translate.instant(`d3.controlCenter.alerts.status.${a.status}`) : a.statusRaw || '—';
  }

  operationLabel(a: OpsAlert): string {
    return a.operation ? this.translate.instant(`d3.controlCenter.alerts.operation.${a.operation}`) : a.operationRaw || '—';
  }

  open(alert: OpsAlert): void {
    this.selected = alert;
  }

  onRowKey(event: KeyboardEvent, alert: OpsAlert): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(alert);
    }
  }

  trackAlert(_: number, a: OpsAlert): string {
    return a.id;
  }

  // ── Health ──────────────────────────────────────────────────

  setRange(range: HealthRange): void {
    if (range === this.range) return;
    this.range = range;
    this.loadHealth();
  }

  setPlatform(platform: HealthPlatform): void {
    if (platform === this.platform) return;
    this.platform = platform;
    this.loadHealth();
  }

  loadHealth(): void {
    this.healthCards.forEach(card => this.loadHealthCard(card));
  }

  /** Each card loads on its own, so one failing app doesn't blank the others. */
  loadHealthCard(card: HealthCard): void {
    card.request?.unsubscribe();
    card.loading = true;
    card.error = null;
    card.request = this.service.getHealth(card.app, this.platform, this.range).subscribe({
      next: body => {
        card.view = readHealth(body);
        card.loading = false;
      },
      error: err => {
        card.view = null;
        card.loading = false;
        card.error = parseControlCenterError(err, this.translate).message;
      },
    });
  }

  metricLabel(key: string): string {
    return fieldLabel(key, this.translate);
  }

  metricValue(m: HealthMetric): string {
    if (m.percent) {
      // "errorRatePercent" is 0–100 already; a bare rate of 0.12 is a fraction.
      const pct = isAlreadyPercent(m.key) || Math.abs(m.value) > 1 ? m.value : m.value * 100;
      return `${this.fmt(pct, 1)}%`;
    }
    return this.fmt(m.value, Number.isInteger(m.value) ? 0 : 2);
  }

  platformLabel(entry: HealthEntry): string {
    if (entry.unknownPlatform) return this.translate.instant('d3.controlCenter.alerts.health.platforms.unknown');
    if (!entry.platform) return '';
    const key = `d3.controlCenter.platforms.${entry.platform.charAt(0).toUpperCase()}${entry.platform.slice(1).toLowerCase()}`;
    const translated = this.translate.instant(key);
    return translated !== key ? translated : entry.platform;
  }

  /** Tooltip explaining the unknown-platform row; null (no title) for real platforms. */
  platformHint(entry: HealthEntry): string | null {
    return entry.unknownPlatform ? this.translate.instant('d3.controlCenter.alerts.health.platforms.unknownHint') : null;
  }

  healthStatusLabel(entry: HealthEntry): string {
    const raw = entry.status ?? '';
    const key = `d3.controlCenter.alerts.health.status.${raw}`;
    const translated = this.translate.instant(key);
    return translated !== key ? translated : raw;
  }

  /**
   * The badge is the core's verdict on its short evaluation window (e.g. the last 5 minutes),
   * while the numbers and chart cover the selected range — say so, or «No data» next to
   * «Requests 68» reads as a contradiction.
   */
  healthStatusHint(entry: HealthEntry): string {
    return entry.windowMinutes
      ? translatePlural(this.translate, 'd3.controlCenter.alerts.health.statusHint', entry.windowMinutes)
      : this.translate.instant('d3.controlCenter.alerts.health.statusHintGeneric');
  }

  healthTone(entry: HealthEntry): 'good' | 'warn' | 'bad' | 'maintenance' | 'neutral' {
    const s = (entry.status ?? '').toLowerCase();
    // Planned downtime, not a fault: its own tone, checked first.
    if (s.includes('maintenance')) return 'maintenance';
    if (/(unhealthy|critical|down|bad|fail)/.test(s)) return 'bad';
    if (/(degraded|warn|elevated)/.test(s)) return 'warn';
    if (/(healthy|ok|good|normal|running)/.test(s)) return 'good';
    return 'neutral';
  }

  spark(entry: HealthEntry) {
    return sparklinePath(entry.points, 240, 48);
  }

  sparkLabel(entry: HealthEntry): string {
    if (!entry.points.length) return '';
    const name = entry.seriesKey ? fieldLabel(entry.seriesKey, this.translate) : '';
    const first = entry.points[0].atUtc;
    const last = entry.points[entry.points.length - 1].atUtc;
    if (first && last) return name ? `${name}: ${this.time(first)} – ${this.time(last)}` : `${this.time(first)} – ${this.time(last)}`;
    return name;
  }

  // ── Delivery channel ────────────────────────────────────────

  ping(): void {
    if (this.pinging) return;
    this.pinging = true;
    this.pingResult = null;
    this.service.pingAlerts().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: body => {
        this.pinging = false;
        const b = (body ?? {}) as Record<string, unknown>;
        const okFlag = [b['ok'], b['success'], b['reachable'], b['isConfigured']].find(v => typeof v === 'boolean') as boolean | undefined;
        const ok = okFlag ?? true;
        const serverText = typeof b['message'] === 'string' ? b['message'] : '';
        this.pingResult = {
          ok,
          message: serverText || this.translate.instant(ok ? 'd3.controlCenter.alerts.channel.ok' : 'd3.controlCenter.alerts.channel.notOk'),
        };
      },
      error: err => {
        this.pinging = false;
        this.pingResult = { ok: false, message: parseControlCenterError(err, this.translate).message };
      },
    });
  }

  confirmTestAlert(): void {
    if (!this.canManage || this.sendingTest) return;
    const data: OfferConfirmDialogData = {
      title: 'd3.controlCenter.alerts.test.confirmTitle',
      message: this.translate.instant('d3.controlCenter.alerts.test.confirmMessage'),
      confirmLabel: 'd3.controlCenter.alerts.test.confirmAction',
      icon: 'send',
      tone: 'warning',
    };
    this.dialog.open(OfferConfirmDialogComponent, { width: '420px', data }).afterClosed()
      .pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.sendTestAlert());
  }

  private sendTestAlert(): void {
    this.sendingTest = true;
    this.service.sendTestAlert().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.sendingTest = false;
        this.toastr.success(this.translate.instant('d3.controlCenter.alerts.test.success'));
        // The test alert shows up at the top of the list.
        this.loadAlerts();
      },
      error: err => {
        this.sendingTest = false;
        this.toastr.error(parseControlCenterError(err, this.translate).message);
      },
    });
  }
}
