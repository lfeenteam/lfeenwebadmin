import {
  ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, NgZone, OnInit, QueryList, ViewChildren, afterNextRender, inject, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatDialog, MatDialogRef, MatDialogState } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subject, Subscription } from 'rxjs';
import { CountUpDirective } from 'src/app/components/dashboard3/count-up/count-up.directive';
import { debounceTime, distinctUntilChanged, filter, map } from 'rxjs/operators';
import { format } from 'date-fns';
import { ar, enUS } from 'date-fns/locale';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import { LoginService } from '../../services/login/login.service';
import {
  EMPTY_ESIM_FILTERS, ESIM_NETWORK_OPTIONS, EsimDestinationOption, EsimDetail, EsimFilters, EsimListItem,
  EsimListQuery, EsimScope, EsimStateAction, EsimStatusBucket, EsimSummary,
  esimDurationKey, esimIsClosed, esimIsUnlimited, esimStatusKey, esimSupportsStateActions,
} from './interfaces/esim.model';
import { isEsimStateStale, resolveEsimError } from './interfaces/esim-error.util';
import { isForbiddenError } from '../../utils/transport-error.util';
import { EsimService } from './services/esim.service';
import { EsimDetailDrawerComponent } from './esim-detail-drawer/esim-detail-drawer.component';
import { EsimFilterDialogComponent } from './esim-filter-dialog/esim-filter-dialog.component';
import { EsimRefundDialogComponent, EsimRefundDialogData, EsimRefundResult } from './esim-refund-dialog/esim-refund-dialog.component';
import {
  EsimReasonAction, EsimStateReasonDialogComponent, EsimStateReasonDialogData, EsimStateReasonResult,
} from './esim-state-reason-dialog/esim-state-reason-dialog.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { BackToCloseService } from 'src/app/services/back-to-close.service';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

type ScopeTab = EsimScope | 'all';

interface EsimRow {
  id: string;
  needsAttention: boolean;
  initials: string;
  userName: string;
  email: string;
  purchasedAt: Date | null;
  coverageName: string;
  coverageCode: string;
  scope: EsimScope;
  planLabel: string;
  isUnlimited: boolean;
  networkType: string;
  carrier: string;
  volumeText: string;
  duration: number;
  durationUnit: string;
  price: number;
  status: EsimStatusBucket;
  expiresAt: Date | null;
  /** BUG-4532: false for a provider that can't suspend / unsuspend / revoke (eSIMerge). */
  supportsStateActions: boolean;
}

const PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 350;

@Component({
  selector: 'app-esim',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, EsimDetailDrawerComponent, EsimFilterDialogComponent, CountUpDirective],
  templateUrl: './esim.component.html',
  styleUrls: ['./esim.component.scss', './esim-layout.scss']
})
export class EsimComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private login = inject(LoginService);
  private service = inject(EsimService);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Where focus goes when the row that opened the refund dialog is gone (BUG-3882). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Row whose refund reloaded the list: refocus its action button once the reload renders (BUG-3882). */
  private focusRowAfterLoad: string | null = null;
  /** List requests aren't cancelled on leave, so focus work must check this. */
  private destroyed = false;

  currentLang = this.translate.currentLang || 'ar';
  activeTab: ScopeTab = 'all';
  filters: EsimFilters = { ...EMPTY_ESIM_FILTERS };
  filterOpen = false;
  /**
   * There's no destinations endpoint, so the dialog offers every destination seen in the
   * pages loaded so far (cleared on language change, since names are localized).
   */
  private destinations = new Map<string, string>();
  coverageOptions: EsimDestinationOption[] = [];
  readonly networkOptions = ESIM_NETWORK_OPTIONS;
  searchQuery = '';
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  private searchInput$ = new Subject<string>();
  currentPage = 1;

  loading = false;
  loadError = false;
  /** The failed list load was a 403 (only meaningful while loadError is true) — BUG-3836. */
  loadForbidden = false;

  summary: EsimSummary | null = null;
  /** SIM shown in the detail drawer; null = drawer closed. */
  selectedSim: EsimDetail | null = null;
  pagedRows: EsimRow[] = [];
  totalCount = 0;
  /** SIMs per scope from the last list answer; null before the first one and after a failed load (BUG-3835). */
  private scopeCounts: Record<EsimScope, number> | null = null;
  /** esimId with a state change in flight — its row actions are disabled meanwhile. */
  actingId: string | null = null;

  private listRequest?: Subscription;
  private summaryRequest?: Subscription;
  private detailRequest?: Subscription;
  /** The drawer's step in the browser history, which Back takes off to close it (BUG-4567); 0 = none. */
  private drawerBackStep = 0;
  private backToClose = inject(BackToCloseService);
  // Left for another page with the drawer open: its step is dropped, never closed on a page that's gone.
  /** The step of a refund / reason dialog opened over the drawer, which Back takes off to close it alone; 0 = none. */
  private dialogBackStep = 0;
  private readonly forgetDrawerBackStep = this.destroyRef.onDestroy(() => {
    if (this.dialogBackStep) this.backToClose.forget(this.dialogBackStep);
    if (this.drawerBackStep) this.backToClose.forget(this.drawerBackStep);
  });

  readonly tabs: { value: ScopeTab; labelKey: string }[] = [
    { value: 'all', labelKey: 'd3.esim.tabs.all' },
    { value: 'Global', labelKey: 'd3.esim.scope.global' },
    { value: 'Regional', labelKey: 'd3.esim.scope.regional' },
    { value: 'Local', labelKey: 'd3.esim.scope.local' },
  ];

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        this.currentLang = event.lang;
        // Destination names, volume text and plan labels are localized server-side.
        this.destinations.clear();
        this.coverageOptions = [];
        this.loadList();
        if (this.selectedSim) this.openDetail(this.selectedSim.esimId);
      });

    this.searchInput$
      .pipe(debounceTime(SEARCH_DEBOUNCE_MS), map(v => v.trim()), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.loadList();
      });
  }

  ngOnInit(): void {
    this.load();
  }

  // ── Layout helpers (display only) ──

  /** Formatters handed to the count-up directive. */
  readonly fmtInt = (n: number) => this.fmt(Math.round(n));
  readonly fmtMoney = (n: number) => this.fmtAmount(n);
  /** BUG-4491: the «%» is part of the formatted number so it shares the KPI's size/weight (the «—» fallback carries none). */
  readonly fmtPercent = (n: number) => `${this.fmt(Math.round(n * 10) / 10)}%`;

  readonly statusOrder: EsimStatusBucket[] = ['Active', 'PendingActivation', 'Suspended', 'Expired', 'Cancelled'];
  /** SIMs per status over all SIMs (no other filter), from the summary; null until it loads. */
  statusCounts: Record<EsimStatusBucket, number | null> = { Active: null, PendingActivation: null, Suspended: null, Expired: null, Cancelled: null };
  /** SIMs needing support follow-up over all SIMs, from the summary; null until it loads. */
  attentionCount: number | null = null;

  private applyCounts(summary: EsimSummary | null): void {
    const c = summary?.statusCounts;
    this.statusCounts = {
      Active: c?.active ?? null,
      PendingActivation: c?.pendingActivation ?? null,
      Suspended: c?.suspended ?? null,
      Expired: c?.expired ?? null,
      Cancelled: c?.cancelled ?? null,
    };
    this.attentionCount = summary?.needsSupportAttentionCount ?? null;
  }

  /** null while no status count is known (summary loading or failed) — shown as «—», not 0 (BUG-3835). */
  get statusSum(): number | null {
    if (this.statusOrder.every(s => this.statusCounts[s] == null)) return null;
    return this.statusOrder.reduce((n, s) => n + (this.statusCounts[s] ?? 0), 0);
  }

  statusShare(bucket: EsimStatusBucket): number {
    const sum = this.statusSum;
    return sum ? ((this.statusCounts[bucket] ?? 0) / sum) * 100 : 0;
  }

  /** Clicking a status in the summary filters the list by it (again = clear). */
  pickStatus(bucket: EsimStatusBucket): void {
    this.onFiltersApplied({ ...this.filters, status: this.filters.status === bucket ? 'all' : bucket });
  }

  toggleAttention(): void {
    this.onFiltersApplied({ ...this.filters, needsAttention: !this.filters.needsAttention });
  }

  avatarTone(i: number): string {
    return `tone-${i % 5}`;
  }

  // Sliding scope thumb (same pattern as the other redesigned pages)
  private readonly zone = inject(NgZone);
  @ViewChildren('tabBtn') private tabBtns?: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;
  private tabsObserver?: ResizeObserver;

  private readonly markDestroyed = this.destroyRef.onDestroy(() => { this.destroyed = true; });

  private readonly thumbInit = afterNextRender(() => {
    this.tabBtns?.changes.subscribe(() => { this.observeTabs(); this.moveThumb(); });
    this.observeTabs();
    this.moveThumb();
    this.destroyRef.onDestroy(() => this.tabsObserver?.disconnect());
  });

  private observeTabs(): void {
    this.tabsObserver?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    this.tabsObserver = new ResizeObserver(() => this.zone.run(() => this.moveThumb()));
    this.tabBtns?.forEach(b => this.tabsObserver!.observe(b.nativeElement));
    // The bar too: a tab can move (another one grew) without its own size changing.
    const bar = this.tabBtns?.first?.nativeElement.parentElement;
    if (bar) this.tabsObserver.observe(bar);
  }

  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.activeTab)?.nativeElement;
    if (!btn) return;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
  }

  /** Suspend / unsuspend / revoke from the drawer — same flow as the row menu. */
  onDrawerState(action: EsimStateAction): void {
    const sim = this.selectedSim;
    if (!sim) return;
    this.onChangeState({
      ...this.toRow({ ...sim, destinationFlagUrl: null } as EsimListItem),
      id: sim.esimId,
    }, action);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get canManageState(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'esim.managestate');
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  /** Deltas read with an explicit sign, e.g. "+12". */
  fmtSigned(value: number): string {
    return `${value > 0 ? '+' : ''}${this.fmt(value)}`;
  }

  fmtAmount(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  fmtSignedAmount(value: number): string {
    return `${value > 0 ? '+' : ''}${this.fmtAmount(value)}`;
  }

  fmtDate(date: Date | null): string {
    if (!date) return '-';
    return format(date, 'd MMMM yyyy', { locale: this.currentLang === 'en' ? enUS : ar });
  }

  durationKey(row: EsimRow): string {
    return esimDurationKey(row.duration, row.durationUnit);
  }

  statusKey(status: EsimStatusBucket): string {
    return esimStatusKey(status);
  }

  load(): void {
    this.loadSummary();
    this.loadList();
  }

  /** Also feeds the status bar and follow-up counts, so they refresh after every action too. */
  private loadSummary(): void {
    this.summaryRequest?.unsubscribe();
    this.summaryRequest = this.service.getSummary().subscribe({
      next: summary => { this.summary = summary; this.applyCounts(summary); },
      error: () => { this.summary = null; this.applyCounts(null); },
    });
  }

  private loadList(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.loadForbidden = false;

    this.listRequest = this.service.getList(this.buildQuery(this.filters, this.currentPage, PAGE_SIZE)).subscribe({
      next: res => {
        this.pagedRows = res.items.map(i => this.toRow(i));
        this.totalCount = res.total;
        this.scopeCounts = { Global: res.globalCount, Regional: res.regionalCount, Local: res.localCount };
        this.rememberDestinations(res.items);
        this.loading = false;
        // The page can fall off the end after a filter change or a revoke elsewhere.
        if (this.currentPage > this.totalPages) this.changePage(this.totalPages);
        this.settleRefundFocus();
      },
      error: err => {
        this.pagedRows = [];
        this.totalCount = 0;
        this.scopeCounts = null;
        this.loading = false;
        this.loadError = true;
        this.loadForbidden = isForbiddenError(err);
        this.settleRefundFocus();
      },
    });
  }

  private buildQuery(f: EsimFilters, page: number, pageSize: number): EsimListQuery {
    return {
      page,
      pageSize,
      destinationType: this.activeTab === 'all' ? undefined : this.activeTab,
      statusBucket: f.status === 'all' ? undefined : f.status,
      destinationCode: f.destination === 'all' ? undefined : f.destination,
      networkType: f.network === 'all' ? undefined : f.network,
      search: this.searchQuery.trim() || undefined,
      // Only sent when on: "false" would hide the flagged SIMs instead of showing everything.
      needsSupportAttention: f.needsAttention ? true : undefined,
    };
  }

  /** null when the counts aren't known (first load, or the list failed) — the tab shows «—». */
  tabCount(tab: ScopeTab): number | null {
    const c = this.scopeCounts;
    if (!c) return null;
    return tab === 'all' ? c.Global + c.Regional + c.Local : c[tab];
  }

  tabCountLabel(tab: ScopeTab): string {
    const n = this.tabCount(tab);
    return n == null ? '—' : this.fmt(n);
  }

  setActiveTab(tab: ScopeTab): void {
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.thumbReady = true;
    setTimeout(() => this.moveThumb());
    this.currentPage = 1;
    this.loadList();
  }

  get hasActiveFilters(): boolean {
    const f = this.filters;
    return f.status !== 'all' || f.destination !== 'all' || f.network !== 'all' || f.needsAttention;
  }

  /** Total a filter selection would show under the current tab and search — previewed by the filter dialog. */
  readonly countFor = (filters: EsimFilters): Observable<number> =>
    this.service.getList(this.buildQuery(filters, 1, 1)).pipe(map(res => res.total));

  onFiltersApplied(filters: EsimFilters): void {
    this.filters = filters;
    this.filterOpen = false;
    this.currentPage = 1;
    this.loadList();
  }

  clearFilters(): void {
    this.filters = { ...EMPTY_ESIM_FILTERS };
    this.searchQuery = '';
    this.searchInput$.next('');
    this.currentPage = 1;
    this.loadList();
  }

  onSearchChange(value: string): void {
    value = clampSearch(value);
    this.searchQuery = value;
    this.searchInput$.next(value);
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.loadList();
  }

  onView(row: EsimRow): void {
    this.openDetail(row.id);
  }

  private openDetail(esimId: string): void {
    this.detailRequest?.unsubscribe();
    this.detailRequest = this.service.getDetail(esimId).subscribe({
      next: detail => {
        this.selectedSim = detail;
        this.addDrawerBackStep();
      },
      error: err => {
        const e = err as { status?: number };
        // A network failure gets the drawer-specific copy; API errors carry their own message.
        // A busy server (503) / unstable connection (408) keeps its own message (resolveEsimError).
        this.toastr.error((!e?.status || e.status >= 500) && e.status !== 503
          ? this.translate.instant('d3.esim.errors.detail')
          : resolveEsimError(err, this.translate));
      },
    });
  }

  onDrawerClosed(): void {
    this.detailRequest?.unsubscribe();
    this.selectedSim = null;
    // Closed by ✕ / Esc / the dimmed page: its step comes off, so the next Back leaves the page as before.
    const step = this.drawerBackStep;
    this.drawerBackStep = 0;
    if (step) this.backToClose.closed(step);
  }

  /**
   * BUG-4567: Back (the phone's or the browser's) with the drawer open closes it and stays on the list,
   * with its tab, filters and page, instead of leaving for the page before (as in HOST and the client).
   * A refresh of the open drawer (after a state change or a refund) keeps the one step.
   */
  private addDrawerBackStep(): void {
    if (this.drawerBackStep || !this.selectedSim || !this.backToClose.isOn()) return;
    this.drawerBackStep = this.backToClose.opened(() => {
      // Back already took the step off.
      this.drawerBackStep = 0;
      if (this.dialog.openDialogs.length) {
        // A dialog still up over the drawer (its own step is taken first, see addDialogBackStep): the drawer
        // stays, with a new step for the next Back. Safe from inside Back's close: the service no longer
        // loops over a step added there (it hung the tab, BUG-4567).
        this.addDrawerBackStep();
        return;
      }
      this.onDrawerClosed();
      this.cdr.markForCheck();
    });
  }

  /**
   * BUG-4567: a refund / reason dialog opened from the drawer gets a step of its own, above the drawer's:
   * Back closes the dialog alone, as its «إلغاء» does (nothing while its request is on its way: it stays,
   * with a new step), and the drawer stays open on the same SIM. MatDialog's own close on Back
   * (closeOnNavigation) is off for it, or it closed the dialog and the drawer's step went with it.
   * Opened from a list row (no drawer), nothing changes.
   */
  private dialogOverDrawer(): { closeOnNavigation?: boolean } {
    return this.drawerBackStep && this.backToClose.isOn() ? { closeOnNavigation: false } : {};
  }

  private addDialogBackStep(ref: MatDialogRef<{ close(): void }>, overDrawer: boolean): void {
    if (!overDrawer || this.dialogBackStep) return;
    const add = () => {
      this.dialogBackStep = this.backToClose.opened(() => {
        // Back already took the step off.
        this.dialogBackStep = 0;
        ref.componentInstance.close();
        // Its request still on its way: the dialog stays, and so does a step for it.
        if (ref.getState() === MatDialogState.OPEN) add();
        this.cdr.markForCheck();
      });
    };
    add();
    // Closed by its own buttons: its step comes off, so the next Back closes the drawer.
    ref.afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      const step = this.dialogBackStep;
      this.dialogBackStep = 0;
      if (step) this.backToClose.closed(step);
    });
  }

  // ── State change (suspend / unsuspend / revoke) ───────────────

  // BUG-4532: a provider that can't change state (eSIMerge) gets none of the three — only the refund stays.
  canSuspend(row: EsimRow): boolean {
    return row.supportsStateActions && row.status === 'Active';
  }

  canUnsuspend(row: EsimRow): boolean {
    return row.supportsStateActions && row.status === 'Suspended';
  }

  canRevoke(row: EsimRow): boolean {
    return row.supportsStateActions && !esimIsClosed(row.status);
  }

  onChangeState(row: EsimRow, action: EsimStateAction): void {
    if (this.actingId) return;
    if (action === 'unsuspend') {
      this.runStateChange(row.id, action);
      return;
    }
    // Suspend / revoke need a support reason (logged with the admin's identity); the dialog
    // sends the request itself. Revoke is final — the dialog carries that warning too.
    this.openStateReason(row, action);
  }

  private openStateReason(row: EsimRow, action: EsimReasonAction): void {
    const esimId = row.id;
    const overDrawer = this.dialogOverDrawer();
    const ref = this.dialog
      .open<EsimStateReasonDialogComponent, EsimStateReasonDialogData, EsimStateReasonResult | undefined>(EsimStateReasonDialogComponent, {
        width: '480px',
        maxWidth: '95vw',
        // A stray backdrop click mustn't hide an in-flight provider call.
        disableClose: true,
        ...overDrawer,
        data: { esimId, action, simLabel: row.userName !== '-' ? `${row.userName} · ${row.coverageName}` : row.coverageName },
      });
    this.addDialogBackStep(ref, 'closeOnNavigation' in overDrawer);
    ref.afterClosed()
      .pipe(filter((r): r is EsimStateReasonResult => !!r), takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (result.kind === 'changed') {
          this.toastr.success(this.translate.instant(`d3.esim.actions.${action}Success`));
        }
        // The response is intentionally thin — re-fetch instead of patching the UI from it.
        this.load();
        if (this.selectedSim?.esimId === esimId) this.openDetail(esimId);
      });
  }

  private runStateChange(esimId: string, action: EsimStateAction): void {
    this.actingId = esimId;
    this.service.changeState(esimId, action).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.actingId = null;
        this.toastr.success(this.translate.instant(`d3.esim.actions.${action}Success`));
        // The response is intentionally thin — re-fetch instead of patching the UI from it.
        this.load();
        if (this.selectedSim?.esimId === esimId) this.openDetail(esimId);
      },
      error: err => {
        this.actingId = null;
        this.toastr.error(resolveEsimError(err, this.translate));
        // The SIM's state moved on elsewhere — re-fetch so the stale action disappears (BUG-3907).
        if (isEsimStateStale(err)) {
          this.load();
          if (this.selectedSim?.esimId === esimId) this.openDetail(esimId);
        }
      },
    });
  }

  // ── Order refund ──────────────────────────────────────────────

  /**
   * The list has no refundable / remaining figures, so the row action loads the SIM's detail
   * first — never offering a refund on an order that has nothing left to refund.
   */
  onRefundRow(row: EsimRow): void {
    if (this.actingId) return;
    this.actingId = row.id;
    this.service.getDetail(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        this.actingId = null;
        // The row's button was disabled while loading, so focus is on <body> by now — MatDialog
        // would restore it there; the row's button is put back by hand instead (BUG-3882).
        this.openRefund(detail, row.id);
      },
      error: err => {
        this.actingId = null;
        this.toastr.error(resolveEsimError(err, this.translate));
        this.refocusRow(row.id);
      },
    });
  }

  /** The row's refund button, or its "⋯" menu button when the refund sits in the menu. */
  private rowActionButton(esimId: string): HTMLElement | null {
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('[data-row-action]'))
      .find(el => el.dataset['rowAction'] === esimId) ?? null;
  }

  /** BUG-3882: back to the row's action button, or to the page heading when that row is gone. */
  private refocusRow(esimId: string): void {
    if (this.destroyed) return;
    // Render first: after a reload the new rows aren't in the DOM yet, so the lookup would miss
    // the row's button and send focus to the heading (BUG-4017).
    this.cdr.detectChanges();
    refocusTriggerOr(this.rowActionButton(esimId), this.cdr, this.listHeading()?.nativeElement);
  }

  private settleRefundFocus(): void {
    // Not yet when this load chained another one (an emptied last page).
    if (this.focusRowAfterLoad === null || this.loading || this.destroyed) return;
    const esimId = this.focusRowAfterLoad;
    this.focusRowAfterLoad = null;
    // Looked up again: the rows were re-rendered by the reload.
    this.refocusRow(esimId);
  }

  onRefundSelected(): void {
    if (this.selectedSim) this.openRefund(this.selectedSim);
  }

  /**
   * Refunds the whole ORDER behind this SIM — one order can cover several SIMs.
   * `fromRowId`: opened from that list row, whose button gets focus back on close (BUG-3882);
   * from the detail drawer MatDialog's own focus restore is kept.
   */
  private openRefund(sim: EsimDetail, fromRowId?: string): void {
    if (this.actingId) return;
    if (!sim.orderId || !sim.isRefundable) {
      this.toastr.info(this.translate.instant('d3.esim.refund.notRefundable'));
      if (fromRowId) this.refocusRow(fromRowId);
      return;
    }
    const esimId = sim.esimId;
    const overDrawer = this.dialogOverDrawer();
    const ref = this.dialog
      .open<EsimRefundDialogComponent, EsimRefundDialogData, EsimRefundResult | undefined>(EsimRefundDialogComponent, {
        width: '560px',
        maxWidth: '95vw',
        ariaLabelledBy: 'esim-refund-title',
        // The dialog owns the request; a stray backdrop click mustn't hide an in-flight refund.
        disableClose: true,
        ...(fromRowId ? { restoreFocus: false } : {}),
        ...overDrawer,
        data: {
          orderId: sim.orderId,
          packageName: sim.packageName,
          totalSar: sim.totalSar,
          refundedSar: sim.refundedSar,
          remainingSar: sim.refundableRemainingSar,
        },
      });
    this.addDialogBackStep(ref, 'closeOnNavigation' in overDrawer);
    if (fromRowId) {
      // Every close, Cancel included; a refund's reload checks again once the rows render.
      ref.afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(result => {
        if (result) this.focusRowAfterLoad = fromRowId;
        this.refocusRow(fromRowId);
      });
    }
    ref.afterClosed()
      .pipe(filter((r): r is EsimRefundResult => !!r), takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (result.kind === 'refunded') {
          this.toastr.success(this.translate.instant(
            result.order.paymentStatus === 'PartiallyRefunded' ? 'd3.esim.refund.partialSuccess' : 'd3.esim.refund.success'));
        }
        // The response is the order, not the SIM — re-fetch so the flag, figures and status update.
        this.load();
        if (this.selectedSim?.esimId === esimId) this.openDetail(esimId);
      });
  }

  private rememberDestinations(items: EsimListItem[]): void {
    let added = false;
    for (const i of items) {
      if (i.destinationCode && !this.destinations.has(i.destinationCode)) {
        this.destinations.set(i.destinationCode, i.destinationName);
        added = true;
      }
    }
    if (added) {
      this.coverageOptions = [...this.destinations]
        .map(([code, name]) => ({ code, name }))
        .sort((a, b) => a.name.localeCompare(b.name, this.currentLang));
    }
  }

  private toRow(s: EsimListItem): EsimRow {
    const userName = s.userName?.trim() || '-';
    return {
      id: s.esimId,
      needsAttention: !!s.needsSupportAttention,
      initials: this.initialsOf(s.userName ?? ''),
      userName,
      email: s.userEmail ?? '-',
      purchasedAt: parseApiUtc(s.createdAtUtc),
      coverageName: s.destinationName,
      coverageCode: s.destinationCode,
      scope: s.destinationType,
      planLabel: s.dataPlanLabel,
      isUnlimited: esimIsUnlimited(s.dataPlanLabel),
      networkType: s.networkType ?? '-',
      carrier: s.operatorsSummary ?? '-',
      volumeText: s.totalVolumeText,
      duration: s.totalDuration,
      durationUnit: s.durationUnit,
      price: s.priceSar,
      status: s.statusBucket,
      expiresAt: parseApiUtc(s.expiresAtUtc),
      supportsStateActions: esimSupportsStateActions(s),
    };
  }

  private initialsOf(name: string): string {
    return nameInitials(name, { fallback: '-' });
  }
}
