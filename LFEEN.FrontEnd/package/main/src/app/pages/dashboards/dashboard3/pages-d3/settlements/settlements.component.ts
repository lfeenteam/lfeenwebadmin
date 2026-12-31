import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, OnInit, QueryList, ViewChildren, afterNextRender, computed, inject, NgZone, viewChild } from '@angular/core';
import { captureDialogTrigger, refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { Subscription, catchError, forkJoin, map, of } from 'rxjs';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { format } from 'date-fns';
import { ar, enUS } from 'date-fns/locale';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { parseApiUtc, riyadhCalendarDaysBetween } from 'src/app/utils/date-format.util';
import { LoginService } from '../../services/login/login.service';
import {
  SettlementDetailDialogChargeback, SettlementDetailDialogComponent, SettlementDetailDialogData, SettlementDetailDialogPlatformDiscount,
  SettlementDialogResult, SettlementPlatformDiscountReconcile, SettlementRemainderInfo,
} from './components/settlement-detail-dialog/settlement-detail-dialog.component';
import { RecalculationDialogComponent, RecalculationDialogData, RecalculationDialogResult } from './components/recalculation-dialog/recalculation-dialog.component';
import {
  ACTIONABLE_STATUSES, CURRENT_TAB_STATUSES, HOLDABLE_STATUSES, OPTIONAL_LIST_STATUSES, PREVIOUS_TAB_STATUSES, RECALCULABLE_STATUSES,
  RELEASABLE_STATUS, RecalculationPreviewItem, RecalculationState,
  Settlement, SettlementChargeback, SettlementDetail, SettlementPlatformFundedDiscount, SettlementSummary, isLatePayout,
  pickOldestOutstanding, recalculationStateOf,
} from './interfaces/settlement.model';
import { resolveSettlementError } from './interfaces/settlement-error.util';
import { groupBookingNumbersOf } from './interfaces/booking-group.util';
import { isForbiddenError } from '../../utils/transport-error.util';
import { SettlementsService } from './services/settlements.service';
import { MerchantDebtsComponent } from './merchant-debts/merchant-debts.component';
import { PaymentChargebacksComponent } from './payment-chargebacks/payment-chargebacks.component';
import { PaymentChargebacksService } from './services/payment-chargebacks.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { normalizeSearchText } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

/** Kept in the URL as `?tab=` (absent = current) so a link can open the debts tab directly. */
type SettlementTab = 'current' | 'previous' | 'debts' | 'chargebacks';
type SettlementSort = 'newest' | 'oldest' | 'amountDesc' | 'amountAsc';
/** BUG-3222: quick filter chips above the current tab's table. */
type QuickFilter = 'all' | 'late' | 'pending';
type StatusClass = 'status-pending' | 'status-approved' | 'status-rejected' | '';

interface SettlementRow {
  id: string;
  payoutReference: string;
  /**
   * Listed by GET recalculation-preview: `needed` = recalculate before executing,
   * `onHold` = blocked (e.g. a refund under manual review). null = not listed / nothing to do.
   */
  recalcState: RecalculationState | null;
  /** '-' when the backend didn't return a merchant name. */
  accountInitials: string;
  partyName: string;
  amount: number | null;
  requestDate: Date | null;
  /**
   * BUG-4158: when the payout started waiting (outstandingSinceUtc, else createdAtUtc). Drives the
   * row's age and the date sorts so they agree with the "oldest pending request" card. The "Late"
   * chip keeps requestDate to match the dashboard's Delayed payouts insight (TAS-3648).
   */
  outstandingSince: Date | null;
  status: string;
  statusKey: string | null;
  statusClass: StatusClass;
  searchText: string;
  /** Previous tab: what was actually transferred, and the bank transfer reference (TRX). */
  transferredAmount: number | null;
  transferRef: string;
  /** undefined = not fetched yet, null = fetched but the backend has no reason on file. */
  rejectionReason?: string | null;
  /** TAS-2552: held by a platform suspension / ban on the merchant (status unchanged). */
  accountId: string;
  payoutsHeld: boolean;
}

const PAGE_SIZE = 8;
/**
 * The "oldest pending request" card warns past this many days. It is not the "Late" filter
 * (isLatePayout, TAS-3648): the card's age comes from outstandingSinceUtc over more statuses.
 */
const OLDEST_FOLLOW_UP_DAYS = 3;
const EMPTY = '-';

// Backend status → the existing status pill styles + translation keys.
// Processing/PartiallyCompleted have no pill of their own in the design, so they
// reuse the closest existing one instead of introducing new colors.
const STATUS_META: Record<string, { key: string; cls: StatusClass }> = {
  Pending: { key: 'pending', cls: 'status-pending' },
  Processing: { key: 'processing', cls: 'status-pending' },
  Completed: { key: 'approved', cls: 'status-approved' },
  PartiallyCompleted: { key: 'partiallyCompleted', cls: 'status-approved' },
  Failed: { key: 'rejected', cls: 'status-rejected' },
  OnHold: { key: 'onHold', cls: 'status-pending' },
};

@Component({
  selector: 'app-settlements',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, MerchantDebtsComponent, PaymentChargebacksComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './settlements.component.html',
  styleUrls: ['./settlements.component.scss', './settlements-layout.scss']
})
export class SettlementsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private dialog = inject(MatDialog);
  private toastr = inject(ToastrService);
  private service = inject(SettlementsService);
  private chargebacksService = inject(PaymentChargebacksService);
  private login = inject(LoginService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly canExecute = computed(() => this.hasPermission('settlements.execute'));
  /**
   * The merchant's page (account-management/review) runs pageAccessGuard('accounts'):
   * its links show only when that same check passes, or they'd lead to 403 (BUG-4386).
   */
  readonly canOpenMerchant = computed(() =>
    canAccessPage(PAGE_ACCESS.accounts, this.login.permissions(), this.login.sidebar()));

  readonly debtsEnabled = PAGE_FLAGS['settlement-debts'];
  /** BUG-1485: "Bank chargebacks" tab (its own list, like debts). */
  readonly chargebacksEnabled = PAGE_FLAGS['payment-chargebacks'];
  /** Open chargebacks, shown next to the tab label; null until known. */
  chargebacksOpenCount: number | null = null;
  /** Merchants with a settlement debt, shown next to the tab label; null until known. */
  debtsCount: number | null = null;
  private debtsCountRequest?: Subscription;
  /** False until the first ?tab= is read, so the initial load always runs. */
  private tabResolved = false;

  /** Payouts listed by recalculation-preview → what they need (keyed by id and by reference — the preview may carry either). */
  private recalcStates = new Map<string, RecalculationState>();
  private recalcCheckRequest?: Subscription;
  recalculatingId: string | null = null;

  private cdr = inject(ChangeDetectorRef);
  /** Where focus goes when the row that opened the recalculation dialog is gone (BUG-3882). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Set by an applied recalculation: refocus once its reload has rendered (undefined = nothing pending). */
  private focusAfterLoad?: HTMLElement | null;
  /** List requests aren't cancelled on leave, so focus work must check this. */
  private destroyed = false;
  private readonly markDestroyed = inject(DestroyRef).onDestroy(() => { this.destroyed = true; });

  currentLang = this.translate.currentLang || 'ar';
  activeTab: SettlementTab = 'current';
  searchQuery = '';
  sortBy: SettlementSort = 'newest';
  quickFilter: QuickFilter = 'all';
  currentPage = 1;

  loading = false;
  loadError = false;
  /** The failed load was a 403 (only meaningful while loadError is true) — BUG-3836. */
  loadForbidden = false;
  viewingId: string | null = null;
  /** BUG-3953: the in-flight details request — the admin's latest pick replaces it, Escape cancels it. */
  private detailRequest?: Subscription;

  /** Rows of the active tab (all statuses of that tab, all pages). */
  private allSettlements: SettlementRow[] = [];
  private filtered: SettlementRow[] = [];
  pagedSettlements: SettlementRow[] = [];

  private listRequest?: Subscription;
  private readonly rejectionReasons = new Map<string, string | null>();
  private readonly rejectionRequests = new Set<string>();

  readonly sortOptions: { value: SettlementSort; labelKey: string }[] = [
    { value: 'newest', labelKey: 'd3.settlements.filters.newest' },
    { value: 'oldest', labelKey: 'd3.settlements.filters.oldest' },
    { value: 'amountDesc', labelKey: 'd3.settlements.filters.amountDesc' },
    { value: 'amountAsc', labelKey: 'd3.settlements.filters.amountAsc' },
  ];

  readonly quickFilters: { value: QuickFilter; labelKey: string }[] = [
    { value: 'all', labelKey: 'd3.settlements.filters.all' },
    { value: 'late', labelKey: 'd3.settlements.filters.late' },
    { value: 'pending', labelKey: 'd3.settlements.status.pending' },
  ];

  /** Chip counts, over every loaded row of the tab (before search). */
  quickCounts: Record<QuickFilter, number> = { all: 0, late: 0, pending: 0 };

  readonly emptyValue = EMPTY;

  /** Stats cards data — comes with the list response; null until loaded. */
  summary: SettlementSummary | null = null;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; setTimeout(() => { this.moveThumb(); this.revealActiveTab(false); }); });
    afterNextRender(() => {
      this.observeTabs();
      this.moveThumb();
      this.tabBtns?.changes.subscribe(() => this.observeTabs());
    });
    inject(DestroyRef).onDestroy(() => this.tabsObserver?.disconnect());
  }

  // ── Layout helpers (display only) ──

  /** Sliding thumb under the active tab, measured so it fits any label width / RTL. */
  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;

  private readonly thumbZone = inject(NgZone);

  private tabsObserver?: ResizeObserver;


  /** Watches every tab's size so the thumb always matches the active tab. */

  private observeTabs() {

    this.tabsObserver?.disconnect();

    if (typeof ResizeObserver === 'undefined') return;

    this.tabsObserver = new ResizeObserver(() => this.thumbZone.run(() => this.moveThumb()));

    this.tabBtns?.forEach((b) => this.tabsObserver!.observe(b.nativeElement));


    // The bar too: a tab can move (another one grew) without its own size changing.


    const bar = this.tabBtns?.first?.nativeElement.parentElement;


    if (bar) this.tabsObserver.observe(bar);

  }


  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.activeTab)?.nativeElement;
    if (!btn) return;
    const first = !this.thumb;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
    if (first) {
      // Tab widths change once the web font is in: measure again (still without sliding).
      document.fonts?.ready.then(() => { this.moveThumb(); this.revealActiveTab(false); });
    }
  }

  /**
   * On a narrow screen the tabs scroll sideways, so bring the active one into view
   * (e.g. a link straight to ?tab=debts). Kept out of moveThumb(), which also runs on every resize.
   */
  private revealActiveTab(smooth: boolean): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.activeTab)?.nativeElement;
    // block: 'nearest' keeps the page itself from scrolling; RTL is handled by the browser.
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  }

  pillTone(row: SettlementRow): string {
    switch (row.status) {
      case 'Completed': return 'is-green';
      case 'PartiallyCompleted': return 'is-amber';
      case 'Failed': return 'is-red';
      case 'OnHold': return '';
      default: return 'is-amber';
    }
  }

  /** Calendar days (Riyadh time) since the request, matching the Today / Yesterday date label. */
  private ageDays(date: Date | null): number {
    return date ? Math.max(0, riyadhCalendarDaysBetween(date)) : 0;
  }

  /** Same rule as the dashboard's "Delayed payouts" insight, so both list the same payouts (TAS-3648). */
  isLate(row: SettlementRow): boolean {
    return isLatePayout(row.status, row.requestDate);
  }

  /** "Today" / "1 day ago" / "5 days ago" for a pending request. */
  ageLabel(row: SettlementRow): string {
    const days = this.ageDays(row.outstandingSince);
    if (days < 1) return this.translate.instant('d3.settlements.dateLabels.today');
    return translatePlural(this.translate, 'd3.settlements.layout.daysAgo', days);
  }

  /** "5 hours" / "1.5 hours", one decimal at most. */
  hoursLabel(hours: number): string {
    return translatePlural(this.translate, 'd3.settlements.stats.hours', Math.round(hours * 10) / 10);
  }

  get oldestIsLate(): boolean {
    const h = this.summary?.oldestOutstandingPayoutAgeHours;
    return h != null && h / 24 > OLDEST_FOLLOW_UP_DAYS;
  }

  /** Oldest age rounded like hoursLabel, so the day check matches what is shown (23.96 → 24 → "1 day"). */
  private get oldestHours(): number | null {
    const h = this.summary?.oldestOutstandingPayoutAgeHours;
    return h == null ? null : Math.round(h * 10) / 10;
  }

  /** Oldest pending request in days (hours under a day). */
  get oldestAgeLabel(): string {
    const h = this.oldestHours;
    if (h == null) return EMPTY;
    if (h < 24) return this.hoursLabel(h);
    return translatePlural(this.translate, 'd3.settlements.layout.days', Math.floor(h / 24));
  }

  /** BUG-4402: the hours line only adds something once the big value is in days. */
  get oldestShowsHours(): boolean {
    const h = this.oldestHours;
    return h != null && h >= 24;
  }

  ngOnInit(): void {
    // The debts tab loads its own list and reports the count, so fetch it here only otherwise.
    if (this.tabFrom(this.route.snapshot.queryParamMap) !== 'debts') this.refreshDebtsCount();
    if (this.chargebacksEnabled && this.tabFrom(this.route.snapshot.queryParamMap) !== 'chargebacks') {
      // The tab's badge only — a failure just hides it.
      this.chargebacksService.list({ pageNumber: 1, pageSize: 1 })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: page => { this.chargebacksOpenCount = page?.openCount ?? null; }, error: () => { this.chargebacksOpenCount = null; } });
    }
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.applyTab(this.tabFrom(params));
        this.quickFilterFromUrl(params);
        this.openFromUrl(params);
      });
  }

  /**
   * ?filter=late (the dashboard's "Delayed payouts" insight, TAS-3648) opens the current tab on
   * the "Late" chip. The param is dropped once read, so the chips stay the admin's own after that.
   */
  private quickFilterFromUrl(params: ParamMap): void {
    if (params.get('filter') !== 'late') return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { filter: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (this.activeTab !== 'current') return;
    this.quickFilter = 'late';
    this.currentPage = 1;
    this.applyFilters();
  }

  /**
   * ?settlementId=<id> (the header search, TAS-2999) opens that payout's details over the
   * list, whatever tab it's on. The param is dropped once read, so a reload doesn't reopen it.
   */
  private openFromUrl(params: ParamMap): void {
    const id = params.get('settlementId')?.trim();
    if (!id) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { settlementId: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (this.viewingId) return;
    this.reopen(id);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get selectedSortLabelKey(): string {
    return this.sortOptions.find(o => o.value === this.sortBy)?.labelKey ?? 'd3.settlements.filters.newest';
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  fmtAmount(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  load(): void {
    // The debts and chargebacks tabs have their own lists.
    if (this.activeTab === 'debts' || this.activeTab === 'chargebacks') return;
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.loadForbidden = false;

    const statuses = this.activeTab === 'current' ? CURRENT_TAB_STATUSES : PREVIOUS_TAB_STATUSES;
    // Pending / OnHold (current tab) and Failed (previous tab) can all need recalculation, so the
    // preview is fetched once with either list. The badge is a hint — execute itself still
    // refuses — so a failing preview must never hide the list.
    const preview$ = this.service.recalculationPreview().pipe(catchError(() => of([] as RecalculationPreviewItem[])));

    this.listRequest = forkJoin([this.service.listAllByStatuses(statuses, OPTIONAL_LIST_STATUSES), preview$]).subscribe({
      next: ([{ items, summary }, preview]) => {
        const unchecked = this.readPreview(preview);
        this.summary = summary;
        this.allSettlements = items.map(s => this.toRow(s));
        this.loading = false;
        this.applyFilters();
        this.checkRecalculations(unchecked);
        this.settleActionFocus();
      },
      error: err => {
        this.summary = null;
        this.allSettlements = [];
        this.loading = false;
        this.loadError = true;
        // 403 is the only case where a retry can't help: the inline state says "no permission"
        // instead of blaming the connection, with no retry button (BUG-3836).
        this.loadForbidden = isForbiddenError(err);
        this.applyFilters();
        this.settleActionFocus();
      },
    });
  }

  /** Tabs switch through the URL; applyTab() reacts to it, so back/forward and links work too. */
  setActiveTab(tab: SettlementTab): void {
    if (tab === this.activeTab) return;
    this.router.navigate([], {
      relativeTo: this.route,
      // A merchant filter belongs to the debts / chargebacks tab it was set on only.
      queryParams: { tab: tab === 'current' ? null : tab, accountId: null, chargebackId: null, cbStatus: null },
      queryParamsHandling: 'merge',
    });
  }

  onDebtsLoaded(count: number): void {
    this.debtsCount = count;
  }

  onChargebacksOpenCount(count: number): void {
    this.chargebacksOpenCount = count;
  }

  private tabFrom(params: ParamMap): SettlementTab {
    const tab = params.get('tab');
    if (tab === 'previous') return 'previous';
    if (tab === 'debts' && this.debtsEnabled) return 'debts';
    if (tab === 'chargebacks' && this.chargebacksEnabled) return 'chargebacks';
    return 'current';
  }

  private applyTab(tab: SettlementTab): void {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true;
    // Only ?accountId= changed (debts filter) — the tab itself is already showing.
    if (this.tabResolved && tab === this.activeTab) return;
    // The first tab appears in place; later changes come from the user, so they scroll smoothly.
    const smooth = this.tabResolved;
    this.tabResolved = true;
    // BUG-3953: details still loading for a row of the tab being left must not open over the new one.
    this.cancelPendingView();
    this.activeTab = tab;
    setTimeout(() => { this.moveThumb(); this.revealActiveTab(smooth); });
    this.currentPage = 1;
    this.quickFilter = 'all';
    if (tab === 'debts' || tab === 'chargebacks') {
      this.listRequest?.unsubscribe();
      this.loading = false;
      return;
    }
    this.load();
  }

  /**
   * Records each previewed payout's state. An item that carries its own dry-run result
   * (hasChanges / blockers) is settled here; the ids of the rest are returned to be checked.
   */
  private readPreview(preview: RecalculationPreviewItem[]): string[] {
    this.recalcCheckRequest?.unsubscribe();
    this.recalcStates = new Map();
    const unchecked: string[] = [];
    for (const p of preview) {
      const id = p.payoutId ?? p.id ?? '';
      const known = p.hasChanges != null || p.blockers != null || p.blockerDetails != null;
      this.setRecalcState(id, p.payoutReference, known ? recalculationStateOf(p) : 'needed');
      if (!known && id) unchecked.push(id);
    }
    return unchecked;
  }

  /**
   * A payout in recalculation-preview may have nothing to recalculate and only a blocker
   * (BUG-2205). Its dry run (saves nothing) tells which, so the badge doesn't send the admin
   * to a recalculation that can't be applied. Until it answers, the row keeps "needs recalculation".
   */
  private checkRecalculations(ids: string[]): void {
    if (!ids.length) return;
    this.recalcCheckRequest = forkJoin(ids.map(id =>
      this.service.getRecalculation(id).pipe(
        map(r => ({ id, ref: r.payoutReference, state: recalculationStateOf(r) })),
        catchError(() => of(null)),
      ),
    )).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(results => {
      for (const r of results) if (r) this.setRecalcState(r.id, r.ref, r.state);
      for (const row of this.allSettlements) row.recalcState = this.recalcStateOfRow(row.id, row.payoutReference, row.status);
    });
  }

  private setRecalcState(id: string | null | undefined, ref: string | null | undefined, state: RecalculationState): void {
    if (id) this.recalcStates.set(id, state);
    if (ref) this.recalcStates.set(ref, state);
  }

  private recalcStateOf(id: string, reference: string | null | undefined): RecalculationState | null {
    const state = this.recalcStates.get(id) ?? (reference ? this.recalcStates.get(reference) : undefined);
    return state && state !== 'none' ? state : null;
  }

  private recalcStateOfRow(id: string, reference: string | null | undefined, status: string): RecalculationState | null {
    return RECALCULABLE_STATUSES.includes(status) ? this.recalcStateOf(id, reference) : null;
  }

  /** Executing or recalculating a payout can settle or create a debt. */
  private refreshDebtsCount(): void {
    if (!this.debtsEnabled || this.activeTab === 'debts') return;
    this.debtsCountRequest?.unsubscribe();
    this.debtsCountRequest = this.service.debts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      // The count is a hint only; a failure just hides it.
      .subscribe({ next: debts => { this.debtsCount = debts.length; }, error: () => { this.debtsCount = null; } });
  }

  onSearchChange(value: string): void {
    this.searchQuery = value;
    this.currentPage = 1;
    this.applyFilters();
  }

  onSortChange(value: SettlementSort): void {
    this.sortBy = value;
    this.currentPage = 1;
    this.applyFilters();
  }

  onQuickFilterChange(value: QuickFilter): void {
    if (value === this.quickFilter) return;
    this.quickFilter = value;
    this.currentPage = 1;
    this.applyFilters();
  }

  private matchesQuickFilter(row: SettlementRow, filter: QuickFilter): boolean {
    if (filter === 'late') return this.isLate(row);
    if (filter === 'pending') return row.status === 'Pending';
    return true;
  }

  /** The "oldest pending request" card can open its request (current tab only, once there is one). */
  get canOpenOldest(): boolean {
    return this.activeTab === 'current' && !this.loading && this.summary?.oldestOutstandingPayoutAgeHours != null
      && this.allSettlements.some(r => r.outstandingSince);
  }

  /**
   * BUG-3222 / BUG-4158: opens the payout the card's age belongs to — summary.oldestOutstandingPayoutId
   * when it's in the loaded list (every page of the tab is loaded), else the row waiting longest.
   */
  openOldest(trigger?: HTMLElement): void {
    if (!this.canOpenOldest || this.viewingId) return;
    const oldest = pickOldestOutstanding(this.allSettlements, this.summary?.oldestOutstandingPayoutId);
    if (oldest) this.onView(oldest, trigger);
  }

  /** TAS-2552: only payouts held by a platform action on their merchant. */
  onlyHeld = false;

  get hasHeldPayouts(): boolean {
    return this.allSettlements.some(r => r.payoutsHeld);
  }

  onOnlyHeldChange(value: boolean): void {
    this.onlyHeld = value;
    this.currentPage = 1;
    this.applyFilters();
  }

  openHeldMerchant(row: SettlementRow, event: Event): void {
    event.stopPropagation();
    if (!this.canOpenMerchant()) return;
    const lang = this.translate.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'account-management', 'review', row.accountId], { queryParams: { tab: 'sanctions' } });
  }

  get totalCount(): number {
    return this.filtered.length;
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
    this.updatePage();
  }

  // Pending requests read best as relative/compact ("Today 12:30 AM"); settled
  // history reads best as an exact, auditable date ("14 October 2023 | 09:45 AM").
  formatRequestDate(date: Date | null): string {
    if (!date) return EMPTY;
    const locale = this.currentLang === 'en' ? enUS : ar;
    const time = format(date, 'hh:mm a', { locale });

    if (this.activeTab === 'previous') {
      return `${format(date, 'd MMMM yyyy', { locale })} | ${time}`;
    }

    // Same Riyadh calendar-day count as ageLabel, so the two lines never disagree.
    const days = riyadhCalendarDaysBetween(date);
    if (days <= 0) {
      return `${this.translate.instant('d3.settlements.dateLabels.today')} ${time}`;
    }
    if (days === 1) {
      return `${this.translate.instant('d3.settlements.dateLabels.yesterday')} ${time}`;
    }
    return `${format(date, 'd MMMM', { locale })} ${time}`;
  }

  /**
   * BUG-3953: picking another payout while one is still loading switches to it — the earlier request
   * is dropped, so the dialog that opens (with its execute/reject actions) is always the latest pick.
   * Clicking the payout already loading just keeps waiting for it.
   */
  onView(row: SettlementRow, trigger?: HTMLElement): void {
    if (this.viewingId === row.id) return;
    this.loadDetails(row.id, trigger);
  }

  /** Escape before the details arrive cancels opening them (once the dialog is up, it handles Escape itself). */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.viewingId !== null && this.dialog.openDialogs.length === 0) this.cancelPendingView();
  }

  /** Drops a details request that hasn't answered yet, so its dialog never opens. */
  private cancelPendingView(): void {
    this.detailRequest?.unsubscribe();
    this.detailRequest = undefined;
    this.viewingId = null;
  }

  /** Loads a payout's details and opens its dialog, replacing any request still in flight. */
  private loadDetails(id: string, trigger?: HTMLElement, onLoaded?: (detail: SettlementDetail) => void): void {
    this.cancelPendingView();
    this.viewingId = id;
    this.detailRequest = this.service.get(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        this.detailRequest = undefined;
        this.viewingId = null;
        onLoaded?.(detail);
        this.openDetailDialog(detail, trigger);
      },
      error: err => {
        this.detailRequest = undefined;
        this.viewingId = null;
        this.toastr.error(resolveSettlementError(err, this.translate));
      },
    });
  }

  private openDetailDialog(detail: SettlementDetail, trigger?: HTMLElement): void {
    const iban = detail.bank?.iban?.trim() || '';
    const meta = STATUS_META[detail.status];
    const isExecuted = detail.status === 'Completed' || detail.status === 'PartiallyCompleted';
    const isPartial = detail.status === 'PartiallyCompleted';
    // A full transfer is recorded with transferredAmount = null — the whole net amount went out.
    const transferred = detail.transferredAmount ?? detail.netAmount;
    const remaining = Math.max(0, Math.round((detail.netAmount - transferred) * 100) / 100);
    // BUG-1489: the API names the original payout itself; the loaded list is only a fallback for an
    // older API (and usually misses it — the original sits on the "previous" tab).
    const isRemainder = detail.isRemainder ?? !!detail.originatingPayoutId;
    const originalId = detail.originalPayoutId?.trim() || detail.originatingPayoutId?.trim() || null;
    const originRef = detail.originatingPayoutReference?.trim()
      || (originalId ? this.allSettlements.find(r => r.id === originalId)?.payoutReference || '' : '');
    const dialogRef = this.dialog.open(SettlementDetailDialogComponent, {
      width: '900px',
      maxWidth: '92vw',
      maxHeight: '92vh',
      panelClass: 'settlement-detail-panel',
      ariaLabelledBy: 'settlement-detail-title',
      data: {
        id: detail.id,
        accountId: detail.accountId,
        netAmount: detail.netAmount,
        needsRecalculation: this.recalcStateOf(detail.id, detail.payoutReference) !== null,
        canExecute: this.canExecute() && ACTIONABLE_STATUSES.includes(detail.status),
        accountPayoutsOnHold: !!detail.accountPayoutsOnHold
          || !!this.allSettlements.find(r => r.id === detail.id)?.payoutsHeld,
        // A Failed / OnHold payout can't be executed here, but can (and may need to) be recalculated.
        canRecalculate: this.canExecute() && RECALCULABLE_STATUSES.includes(detail.status),
        // BUG-3879: same Settlements.Execute permission; independent of the merchant-wide sanction hold.
        canHold: this.canExecute() && HOLDABLE_STATUSES.includes(detail.status),
        canReleaseHold: this.canExecute() && detail.status === RELEASABLE_STATUS,
        accountName: detail.merchantName?.trim() || EMPTY,
        hostName: detail.hostName?.trim() || EMPTY,
        phone: detail.contactPhoneNumber?.trim() || EMPTY,
        amountFormatted: this.fmtAmount(detail.netAmount),
        currencyIconSrc: this.currencyIconSrc,
        isTextCurrency: this.currentLang === 'en',
        bankAccountHolder: detail.bank?.beneficiaryName?.trim() || EMPTY,
        bankName: detail.bank?.bankName?.trim() || EMPTY,
        bankAccountNumber: EMPTY,
        iban: iban || EMPTY,
        confirmedIban: detail.bank?.iban ?? '',
        hasIban: !!iban,
        swiftCode: detail.bank?.swiftCode?.trim() || EMPTY,
        bankVerified: detail.bankInfoStatus === 'Approved',
        payoutReference: detail.payoutReference?.trim() || EMPTY,
        requestDateLabel: this.fmtDetailDate(detail.createdAtUtc, true),
        periodLabel: `${this.fmtDetailDate(detail.periodStartUtc)} - ${this.fmtDetailDate(detail.periodEndUtc)}`,
        grossFormatted: this.fmtAmount(detail.grossAmount),
        feeFormatted: this.fmtAmount(detail.platformFee),
        entries: (detail.entries ?? []).map(e => ({
          bookingNumber: e.bookingNumber?.trim() || EMPTY,
          gross: this.fmtAmount(e.grossAmount),
          fee: this.fmtAmount(e.feeAmount),
          net: this.fmtAmount(e.netAmount),
          isRefundAfterSettlement: e.isRefundAfterSettlement === true,
          isExtension: e.isExtension === true,
          groupBookingNumbers: groupBookingNumbersOf(e.groupBookingNumbers),
        })),
        statusKey: meta ? `d3.settlements.status.${meta.key}` : null,
        statusLabel: detail.status || EMPTY,
        statusClass: meta?.cls ?? '',
        isExecuted,
        isPartial,
        transferredFormatted: this.fmtAmount(transferred),
        remainingFormatted: this.fmtAmount(remaining),
        partialReason: detail.partialSettlementReason?.trim() || EMPTY,
        bankTransferReference: detail.bankTransferReference?.trim() || EMPTY,
        processedAtLabel: this.fmtDetailDate(detail.completedAtUtc ?? detail.processedAtUtc ?? detail.lastActionAtUtc, true),
        processedBy: detail.lastActionByAdminName?.trim() || EMPTY,
        receiptUrl: detail.receiptUrl?.trim() || null,
        rejectionReason: detail.status === 'Failed' ? (detail.notes?.trim() || null) : null,
        isRemainder,
        originatingReference: originRef,
        remainder: isRemainder ? this.toRemainderInfo(detail, originalId) : null,
        chargebacks: (detail.chargebacks ?? []).map(c => this.toChargebackLine(c)),
        platformDiscounts: (detail.platformFundedDiscounts ?? []).map(d => this.toPlatformDiscountLine(d)),
        platformDiscountsReconcile: isRemainder ? null : this.toPlatformDiscountReconcile(detail),
      } as SettlementDetailDialogData
    });

    // Any result means the payout changed on the server (or turned out stale) —
    // reload so statuses and the leftover Pending payout of a partial transfer show up.
    dialogRef.afterClosed().subscribe((result?: SettlementDialogResult) => {
      // MatDialog restores focus to whatever was focused when it opened; if that was <body>
      // (opened by a row click, or reopened after a recalculation) put it back on the row's eye button.
      if (trigger?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
        trigger.focus();
      }
      if (!result) return;
      // A remainder's link to its original payout: open that one; reload only if the list went stale.
      if (result.decision === 'openOriginal') {
        if (result.refresh) { this.load(); this.refreshDebtsCount(); }
        this.openById(result.id, trigger);
        return;
      }
      this.load();
      this.refreshDebtsCount();
      // Recalculated from inside the dialog: reopen it on the new totals so execute can go ahead.
      if (result.decision === 'recalculated') this.reopen(detail.id, trigger);
    });
  }

  /**
   * BUG-1489: how a remainder payout came about. Null when the API didn't send the figures (older
   * build) — the dialog then falls back to the one-line notice.
   */
  private toRemainderInfo(detail: SettlementDetail, originalId: string | null): SettlementRemainderInfo | null {
    if (detail.originalNetAmount == null && detail.previouslyTransferredAmount == null) return null;
    const num = (v: number | null | undefined): string => (typeof v === 'number' ? this.fmtAmount(v) : EMPTY);
    return {
      originalPayoutId: originalId,
      originalNetFormatted: num(detail.originalNetAmount),
      previouslyTransferredFormatted: num(detail.previouslyTransferredAmount),
      // This payout's own amount is the remainder; netAmount covers a missing remainderAmount.
      remainderFormatted: num(detail.remainderAmount ?? detail.netAmount),
      partialReason: detail.originatingPartialReason?.trim() || EMPTY,
    };
  }

  /** Opens a payout's details by id — e.g. a remainder's original, which may be on another tab. */
  private openById(id: string, trigger?: HTMLElement): void {
    if (this.viewingId) return;
    this.loadDetails(id, trigger);
  }

  /** BUG-1485: a payout's chargeback, as the detail dialog lists it. */
  private toChargebackLine(c: SettlementChargeback): SettlementDetailDialogChargeback {
    const kind = c.kind === 'Deduction' ? 'deduction' : c.kind === 'Return' ? 'return' : 'paymentLine';
    const amount = typeof c.amount === 'number' ? c.amount : 0;
    const status = (c.status ?? '').trim();
    return {
      chargebackId: c.chargebackId?.trim() || null,
      kind,
      bookingNumber: c.bookingNumber?.trim() || EMPTY,
      reference: c.reference?.trim() || EMPTY,
      amount: (amount > 0 ? '+' : '') + this.fmtAmount(amount),
      statusKey: ['Open', 'Won', 'Lost'].includes(status) ? `d3.chargebacks.status.${status}` : null,
      status: status || EMPTY,
    };
  }

  /** BUG-3877: one platform-funded discount line; the offer / coupon split only when both are there. */
  private toPlatformDiscountLine(d: SettlementPlatformFundedDiscount): SettlementDetailDialogPlatformDiscount {
    const offer = typeof d.offerAmount === 'number' ? d.offerAmount : 0;
    const coupon = typeof d.groupCouponAmount === 'number' ? d.groupCouponAmount : 0;
    const amount = typeof d.amount === 'number' ? d.amount : offer + coupon;
    const split = offer > 0 && coupon > 0;
    return {
      bookingNumber: d.bookingNumber?.trim() || EMPTY,
      offerId: d.offerId != null ? String(d.offerId) : '',
      offerAmount: split ? this.fmtAmount(offer) : null,
      groupCouponAmount: coupon > 0 && (split || !d.offerId) ? this.fmtAmount(coupon) : null,
      amount: (amount > 0 ? '+' : '') + this.fmtAmount(amount),
    };
  }

  /**
   * BUG-3877: "bookings gross + platform discounts = payout gross", shown only when it holds
   * (chargeback lines or an older API can make it not add up — then no line rather than a wrong one).
   */
  private toPlatformDiscountReconcile(detail: SettlementDetail): SettlementPlatformDiscountReconcile | null {
    const discounts = detail.platformFundedDiscounts ?? [];
    const entries = detail.entries ?? [];
    if (!discounts.length || !entries.length) return null;
    const cents = (v: number): number => Math.round(v * 100);
    const entriesGross = entries.reduce((s, e) => s + cents(e.grossAmount ?? 0), 0);
    const discountTotal = discounts.reduce((s, d) => s + cents(typeof d.amount === 'number' ? d.amount : 0), 0);
    if (entriesGross + discountTotal !== cents(detail.grossAmount ?? 0)) return null;
    return {
      entriesGross: this.fmtAmount(entriesGross / 100),
      discounts: this.fmtAmount(discountTotal / 100),
      gross: this.fmtAmount(detail.grossAmount),
    };
  }

  private reopen(id: string, trigger?: HTMLElement): void {
    this.loadDetails(id, trigger, detail => {
      this.recalcStates.delete(detail.id);
      this.recalcStates.delete(detail.payoutReference);
    });
  }

  onRecalculate(row: SettlementRow): void {
    if (this.recalculatingId || !this.canExecute()) return;
    const trigger = captureDialogTrigger();
    this.recalculatingId = row.id;
    this.dialog.open<RecalculationDialogComponent, RecalculationDialogData, RecalculationDialogResult>(RecalculationDialogComponent, {
      width: '560px',
      maxWidth: '92vw',
      maxHeight: '92vh',
      ariaLabelledBy: 'recalculation-dialog-title',
      // Every row's button stays disabled until afterClosed, so focus is put back there by hand (BUG-3882).
      restoreFocus: false,
      data: {
        id: row.id,
        payoutReference: row.payoutReference || EMPTY,
        accountName: row.partyName,
        currencyIconSrc: this.currencyIconSrc,
        isTextCurrency: this.currentLang === 'en',
      },
    }).afterClosed().subscribe(result => {
      this.recalculatingId = null;
      if (result?.applied) {
        this.load();
        this.refreshDebtsCount();
      }
      this.restoreActionFocus(trigger);
    });
  }

  /**
   * BUG-3882: back to the row's button, or to the page heading when that row is gone. After an
   * applied recalculation the row may lose its button once the reload renders, so it is checked again then.
   */
  private restoreActionFocus(trigger: HTMLElement | null): void {
    if (this.destroyed) return;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
    if (this.loading) this.focusAfterLoad = trigger;
  }

  private settleActionFocus(): void {
    if (this.destroyed || this.focusAfterLoad === undefined) return;
    const trigger = this.focusAfterLoad;
    this.focusAfterLoad = undefined;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
  }

  private fmtDetailDate(value: string | null, withTime = false): string {
    const date = parseApiUtc(value);
    if (!date) return EMPTY;
    const locale = this.currentLang === 'en' ? enUS : ar;
    const day = format(date, 'd MMMM yyyy', { locale });
    return withTime ? `${day} | ${format(date, 'hh:mm a', { locale })}` : day;
  }

  private toRow(s: Settlement): SettlementRow {
    const name = s.merchantName?.trim() || '';
    const meta = STATUS_META[s.status];
    const cached = this.rejectionReasons.get(s.id);
    return {
      id: s.id,
      payoutReference: s.payoutReference?.trim() || '',
      recalcState: this.recalcStateOfRow(s.id, s.payoutReference, s.status),
      accountInitials: name ? this.initialsOf(name) : EMPTY,
      partyName: name || EMPTY,
      amount: typeof s.netAmount === 'number' ? s.netAmount : null,
      requestDate: parseApiUtc(s.createdAtUtc),
      outstandingSince: parseApiUtc(s.outstandingSinceUtc ?? null) ?? parseApiUtc(s.createdAtUtc),
      status: s.status,
      statusKey: meta ? `d3.settlements.status.${meta.key}` : null,
      statusClass: meta?.cls ?? '',
      // BUG-3888: folded the same way as the query, so «C٤٢٣٤» finds «PAY-…-C4234AC7».
      searchText: normalizeSearchText(`${name} ${s.payoutReference ?? ''} ${s.bankTransferReference ?? ''}`),
      transferredAmount: typeof s.transferredAmount === 'number' ? s.transferredAmount
        : s.status === 'Completed' && typeof s.netAmount === 'number' ? s.netAmount : null,
      transferRef: s.bankTransferReference?.trim() || '',
      rejectionReason: cached,
      accountId: s.accountId,
      payoutsHeld: !!s.accountPayoutsOnHold,
    };
  }

  private initialsOf(name: string): string {
    return nameInitials(name, { fallback: EMPTY });
  }

  private applyFilters(): void {
    // Arabic / Persian digits as Latin, case and hamza forms folded (BUG-3888).
    const q = normalizeSearchText(this.searchQuery);
    let list = q ? this.allSettlements.filter(r => r.searchText.includes(q)) : [...this.allSettlements];
    // Every page of the tab is already loaded, so this is the same as ?payoutsOnHold=true on the server.
    if (this.onlyHeld) list = list.filter(r => r.payoutsHeld);
    // The chips belong to the current tab only.
    const quick: QuickFilter = this.activeTab === 'current' ? this.quickFilter : 'all';
    this.quickCounts = {
      all: this.allSettlements.length,
      late: this.allSettlements.filter(r => this.matchesQuickFilter(r, 'late')).length,
      pending: this.allSettlements.filter(r => this.matchesQuickFilter(r, 'pending')).length,
    };
    if (quick !== 'all') list = list.filter(r => this.matchesQuickFilter(r, quick));
    // BUG-4158: same date as the row's age and the oldest card (createdAtUtc when not outstanding).
    const time = (r: SettlementRow) => r.outstandingSince?.getTime() ?? 0;
    // Rows without an amount go last whichever way the amount is sorted.
    const amount = (r: SettlementRow, desc: boolean) => r.amount ?? (desc ? -Infinity : Infinity);
    list.sort((a, b) => {
      switch (this.sortBy) {
        case 'oldest': return time(a) - time(b);
        case 'amountDesc': return amount(b, true) - amount(a, true) || time(b) - time(a);
        case 'amountAsc': return amount(a, false) - amount(b, false) || time(b) - time(a);
        default: return time(b) - time(a);
      }
    });
    this.filtered = list;
    this.currentPage = Math.min(this.currentPage, this.totalPages);
    this.updatePage();
  }

  private updatePage(): void {
    const start = (this.currentPage - 1) * PAGE_SIZE;
    this.pagedSettlements = this.filtered.slice(start, start + PAGE_SIZE);
    this.loadRejectionReasons();
  }

  // The list endpoint always returns `notes: null`, so the rejection reason shown
  // under a Failed status is fetched from the detail endpoint — only for the rows
  // on the visible page, and only once per row.
  private loadRejectionReasons(): void {
    for (const row of this.pagedSettlements) {
      if (row.status !== 'Failed' || row.rejectionReason !== undefined || this.rejectionRequests.has(row.id)) continue;
      this.rejectionRequests.add(row.id);
      this.service.get(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: detail => {
          const reason = detail.notes?.trim() || null;
          this.rejectionReasons.set(row.id, reason);
          this.rejectionRequests.delete(row.id);
          row.rejectionReason = reason;
        },
        error: () => { this.rejectionRequests.delete(row.id); },
      });
    }
  }

  private hasPermission(permission: string): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === permission);
  }
}
