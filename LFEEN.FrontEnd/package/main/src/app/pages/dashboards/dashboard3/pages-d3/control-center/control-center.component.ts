import { AfterViewInit, Component, DestroyRef, ElementRef, HostListener, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { API_APP, ApiPlatform, ControlCenterSummary, ControlCenterTab, SummaryAppGroup, SummaryPlatform } from './interfaces/control-center.model';
import { parseControlCenterError } from './interfaces/control-center-error.util';
import { formatRiyadh } from './interfaces/riyadh-time.util';
import { ControlCenterService } from './services/control-center.service';
import { AppUpdatesComponent } from './app-updates/app-updates.component';
import { MaintenanceComponent } from './maintenance/maintenance.component';
import { SeasonalThemesComponent } from './seasonal-themes/seasonal-themes.component';
import { AlertsHealthComponent } from './alerts-health/alerts-health.component';
import { APP_RUNTIME_PERMISSIONS, hasAppRuntimePermission } from './interfaces/control-center-permissions';
import { LoginService } from '../../services/login/login.service';
import { ActivatedRoute, Router } from '@angular/router';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';
import { MatDialog } from '@angular/material/dialog';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';

const DEFAULT_TAB: ControlCenterTab = 'maintenance';
const PLATFORM_ORDER: ApiPlatform[] = ['Android', 'Ios'];

/**
 * Control Center page: summary cards + platform status (GET /summary) above the tabs,
 * each its own component. Every successful save in a tab reloads the summary.
 */
@Component({
  selector: 'app-control-center',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, AppPluralPipe, DashboardEmptyComponent, DashboardLoadingComponent, AppUpdatesComponent, MaintenanceComponent, SeasonalThemesComponent, AlertsHealthComponent, RovingFocusDirective],
  templateUrl: './control-center.component.html',
  styleUrl: './control-center.component.scss'
})
export class ControlCenterComponent implements OnInit, AfterViewInit, HasUnsavedChanges {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private service = inject(ControlCenterService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  @ViewChild('tabsNav') private tabsNav?: ElementRef<HTMLElement>;
  @ViewChild(MaintenanceComponent) private maintenanceTab?: MaintenanceComponent;
  @ViewChild(AppUpdatesComponent) private updatesTab?: AppUpdatesComponent;
  @ViewChild(AlertsHealthComponent) private alertsTab?: AlertsHealthComponent;
  private readonly dialog = inject(MatDialog);
  private openConfirm: Promise<boolean> | null = null;
  /** More tabs hidden past the start / end edge — drives the arrow cues on narrow screens. */
  canScrollStart = false;
  canScrollEnd = false;

  currentLang = this.translate.currentLang || 'ar';
  activeTab: ControlCenterTab = DEFAULT_TAB;

  summary: ControlCenterSummary | null = null;
  summaryError: string | null = null;
  private summaryRequest?: Subscription;

  readonly tabs: { value: ControlCenterTab; labelKey: string; icon: string }[] = [
    { value: 'maintenance', labelKey: 'd3.controlCenter.tabs.maintenance', icon: 'tool' },
    { value: 'updates', labelKey: 'd3.controlCenter.tabs.updates', icon: 'download' },
    { value: 'themes', labelKey: 'd3.controlCenter.tabs.themes', icon: 'palette' },
    // Alerts read with AppRuntime.View — the same permission the page guard checks, so
    // anyone who reaches the page may see the tab; without it the guard keeps them out.
    ...(hasAppRuntimePermission(inject(LoginService), APP_RUNTIME_PERMISSIONS.view)
      ? [{ value: 'alerts' as const, labelKey: 'd3.controlCenter.tabs.alerts', icon: 'bell-ringing' }]
      : []),
  ];

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.currentLang = event.lang;
        // Label widths change with the language.
        setTimeout(() => this.updateTabsScroll());
      });
  }

  ngOnInit(): void {
    // Followed, not read once: the side menu reuses this page when only the query changes.
    // A query-only change doesn't run the route's canDeactivate, so unsaved edits in the
    // open tab are asked about here (BUG-4245).
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => {
        const tab = q.get('tab');
        const next = this.tabs.find(t => t.value === tab)?.value ?? DEFAULT_TAB;
        if (next === this.activeTab) return;
        if (!this.hasUnsavedChanges()) {
          this.activeTab = next;
          return;
        }
        this.confirmDiscard().then(leave => {
          if (leave) this.activeTab = next;
          // Staying: put the open tab back in the address bar.
          else this.syncTabToUrl(this.activeTab);
        });
      });
    this.loadSummary();
  }

  // ── Unsaved edits (BUG-4245) ───────────────────────────────

  /** Only the open tab is rendered, so at most one of these exists at a time. */
  hasUnsavedChanges(): boolean {
    return [this.maintenanceTab, this.updatesTab, this.alertsTab].some(tab => tab?.hasUnsavedChanges() ?? false);
  }

  /** One "leave without saving?" at a time, whatever asked for it (tab, side menu, guard). */
  confirmDiscard(): Promise<boolean> {
    if (!this.openConfirm) {
      const answer = confirmLeaveUnsaved(this.dialog);
      const clear = () => { if (this.openConfirm === answer) this.openConfirm = null; };
      answer.then(clear, clear);
      this.openConfirm = answer;
    }
    return this.openConfirm;
  }

  /** Reload / closing the browser tab: the browser's own "leave site?" prompt. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  ngAfterViewInit(): void {
    // Tab labels come from translations, so measure after they've rendered.
    setTimeout(() => this.updateTabsScroll());
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  // ── Summary ─────────────────────────────────────────────────

  loadSummary(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryError = null;
    this.summaryRequest = this.service.getSummary().subscribe({
      next: summary => { this.summary = summary; },
      error: err => {
        this.summary = null;
        this.summaryError = parseControlCenterError(err, this.translate).message;
      },
    });
  }

  /** The managed apps (client, merchant, service, driver) on Android + iOS only. */
  get platforms(): SummaryPlatform[] {
    const apps = Object.values(API_APP);
    return (this.summary?.platforms ?? []).filter(
      p => apps.includes(p.app) && (p.platform === 'Android' || p.platform === 'Ios'),
    );
  }

  /**
   * One card per app, in API_APP order, Android row before iOS. An app the summary
   * didn't return gets no card (rather than an empty one).
   */
  get appGroups(): SummaryAppGroup[] {
    const platforms = this.platforms;
    return Object.values(API_APP)
      .map(app => ({
        app,
        platforms: platforms
          .filter(p => p.app === app)
          .sort((a, b) => PLATFORM_ORDER.indexOf(a.platform) - PLATFORM_ORDER.indexOf(b.platform)),
      }))
      .filter(group => group.platforms.length > 0);
  }

  trackPlatform(p: SummaryPlatform): string {
    return `${p.app}-${p.platform}`;
  }

  /** "Latest 1.4.0 · Min 1.2.0"; null when neither is configured. */
  versionsLabel(p: SummaryPlatform): string | null {
    const parts: string[] = [];
    if (p.latestVersion) parts.push(this.translate.instant('d3.controlCenter.apps.latest', { version: p.latestVersion }));
    if (p.minSupportedVersion) parts.push(this.translate.instant('d3.controlCenter.apps.min', { version: p.minSupportedVersion }));
    return parts.length ? parts.join(' · ') : null;
  }

  statusKey(p: SummaryPlatform): string {
    return `d3.controlCenter.status.${p.status}`;
  }

  scheduledAt(p: SummaryPlatform): string | null {
    return p.status === 'MaintenanceScheduled' && p.maintenanceStartsAtUtc
      ? formatRiyadh(p.maintenanceStartsAtUtc, this.currentLang)
      : null;
  }

  get lastUpdatedLabel(): string | null {
    return this.summary?.lastUpdatedAtUtc ? formatRiyadh(this.summary.lastUpdatedAtUtc, this.currentLang) : null;
  }

  // ── Tabs ────────────────────────────────────────────────────

  setActiveTab(tab: ControlCenterTab, event?: Event): void | Promise<void> {
    // Read now: currentTarget is cleared once the click has been handled.
    const button = event?.currentTarget as HTMLElement | undefined;
    const open = () => {
      this.activeTab = tab;
      this.syncTabToUrl(tab);
      // Bring a half-hidden tab fully into view once picked.
      button?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    };
    // Leaving the open tab destroys its form, so unsaved edits are asked about first (BUG-4245).
    if (tab === this.activeTab || !this.hasUnsavedChanges()) return open();
    return this.confirmDiscard().then(leave => { if (leave) open(); });
  }

  /** BUG-3952: the tab lives in the URL so a copied link opens on it. */
  private syncTabToUrl(tab: ControlCenterTab): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === DEFAULT_TAB ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  @HostListener('window:resize')
  updateTabsScroll(): void {
    const nav = this.tabsNav?.nativeElement;
    if (!nav) return;
    // In RTL scrollLeft runs 0 → negative, so work with its magnitude.
    const scrolled = Math.abs(nav.scrollLeft);
    this.canScrollStart = scrolled > 1;
    this.canScrollEnd = scrolled + nav.clientWidth < nav.scrollWidth - 1;
  }

  scrollTabs(toward: 'start' | 'end'): void {
    const nav = this.tabsNav?.nativeElement;
    if (!nav) return;
    const step = nav.clientWidth * 0.6;
    const sign = (toward === 'end' ? 1 : -1) * (this.currentDir === 'rtl' ? -1 : 1);
    nav.scrollBy({ left: sign * step, behavior: 'smooth' });
  }
}
