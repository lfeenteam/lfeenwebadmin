import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, OnInit, QueryList, ViewChildren, afterNextRender, computed, inject, NgZone, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, timer } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { ListingBanService } from '../../services/listing-ban.service';
import { isForbiddenError, transportErrorMessage } from '../../utils/transport-error.util';
import { LoginService } from '../../services/login/login.service';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { ListingBanRefund, NO_REFUND_REASON_OPTIONS, REFUND_SOURCES, RefundListFilters, RefundSource, RefundStatus } from '../../interfaces/listing-ban.model';
import { RefundResolveDialogComponent, RefundResolveDialogData, RefundResolveResult } from './refund-resolve-dialog/refund-resolve-dialog.component';
import { RefundRetryDialogComponent, RefundRetryDialogData } from './refund-retry-dialog/refund-retry-dialog.component';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { captureDialogTrigger, refocusDialogTrigger, refocusTriggerOr } from 'src/app/utils/dialog-trigger-focus.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { normalizeSearchText } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';
import { SanctionSelectComponent, SanctionSelectOption } from 'src/app/components/dashboard3/sanctions/sanction-select/sanction-select.component';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

type RefundTab = RefundStatus | 'All';

const PAGE_SIZE = 20;
// The retry itself runs in the background a few seconds after the API returns.
const RETRY_REFRESH_DELAY_MS = 8000;

const STATUS_META: Record<RefundStatus, { key: string; cls: string }> = {
  Pending:      { key: 'd3.banRefunds.status.pending',      cls: 'st-pending'  },
  Succeeded:    { key: 'd3.banRefunds.status.succeeded',    cls: 'st-success'  },
  ManualReview: { key: 'd3.banRefunds.status.manualReview', cls: 'st-danger'   },
  Resolved:     { key: 'd3.banRefunds.status.resolved',     cls: 'st-neutral'  },
};

// failureReasonCode → translation key; fallback for when the backend sends no localized failureReason.
const FAILURE_REASON_KEYS: Record<string, string> = {
  GATEWAY_ERROR:          'd3.banRefunds.failureReasons.gatewayError',
  REQUIRES_MANUAL_REVIEW: 'd3.banRefunds.failureReasons.requiresManualReview',
  MAX_ATTEMPTS_REACHED:   'd3.banRefunds.failureReasons.maxAttemptsReached',
  UNKNOWN:                'd3.banRefunds.failureReasons.unknown',
};

// errorCode → translation key; all of these mean the row changed underneath us, so reload.
const ERROR_KEYS: Record<string, string> = {
  REFUND_NOT_IN_MANUAL_REVIEW: 'd3.banRefunds.errors.notInManualReview',
  NOT_FOUND:                   'd3.banRefunds.errors.notFound',
};

@Component({
  selector: 'app-ban-refunds',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, MatTooltipModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe, SanctionSelectComponent, RovingFocusDirective],
  templateUrl: './ban-refunds.component.html',
  styleUrls: ['./ban-refunds.component.scss', './ban-refunds-layout.scss']
})
export class BanRefundsComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private banService = inject(ListingBanService);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private cdr = inject(ChangeDetectorRef);

  readonly canManage = computed(() => this.login.permissions().some(p => p.toLowerCase() === 'banrefunds.manage'));

  readonly tabs: { id: RefundTab; labelKey: string }[] = [
    { id: 'All',          labelKey: 'd3.banRefunds.tabs.all'            },
    { id: 'ManualReview', labelKey: 'd3.banRefunds.status.manualReview' },
    { id: 'Pending',      labelKey: 'd3.banRefunds.status.pending'      },
    { id: 'Succeeded',    labelKey: 'd3.banRefunds.status.succeeded'    },
    { id: 'Resolved',     labelKey: 'd3.banRefunds.status.resolved'     },
  ];

  activeTab: RefundTab = 'All';
  rows: ListingBanRefund[] = [];
  currentPage = 1;
  totalCount = 0;
  loading = false;
  loadError = false;
  /** The failed list load was a 403 (only meaningful while loadError is true) — BUG-3836. */
  loadForbidden = false;
  /** Row ids with a retry/resolve request in flight. */
  busyIds = new Set<number>();
  /** Rows retried in this session and waiting for the background attempt. */
  retryingIds = new Set<number>();

  private loadSub?: Subscription;
  private refreshSub?: Subscription;
  private countSubs: Subscription[] = [];

  /** Where focus goes when the row that opened a dialog is gone or still locked (BUG-3882). */
  private listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  /** Set by an action that reloads the list: refocus once that reload has rendered (undefined = nothing pending). */
  private focusAfterLoad?: HTMLElement | null;

  // ── Layout state (display only) ──

  /** Total per tab, for the summary and the tab badges; null until known. */
  counts: Record<RefundTab, number | null> = { All: null, ManualReview: null, Pending: null, Succeeded: null, Resolved: null };

  readonly statusParts: { id: RefundStatus; labelKey: string; tone: string }[] = [
    { id: 'ManualReview', labelKey: 'd3.banRefunds.status.manualReview', tone: 'red'   },
    { id: 'Pending',      labelKey: 'd3.banRefunds.status.pending',      tone: 'amber' },
    { id: 'Succeeded',    labelKey: 'd3.banRefunds.status.succeeded',    tone: 'green' },
    { id: 'Resolved',     labelKey: 'd3.banRefunds.status.resolved',     tone: 'grey'  },
  ];

  /** Filters the loaded page only — the endpoint has no search. */
  searchQuery = '';
  /** Rows whose detail strip is open. */
  openIds = new Set<number>();

  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;

  constructor() {
    afterNextRender(() => {
      this.observeTabs();
      this.moveThumb();
      this.tabBtns?.changes.subscribe(() => this.observeTabs());
    });
    inject(DestroyRef).onDestroy(() => this.tabsObserver?.disconnect());
  }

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
      document.fonts?.ready.then(() => this.moveThumb());
    }
  }

  /** Rows to show: the search filter, and in "All" the ones waiting for a decision first. */
  get visibleRows(): ListingBanRefund[] {
    // «٢٦٠٩…» finds booking «2609…» (BUG-3888).
    const q = normalizeSearchText(this.searchQuery);
    const rows = q
      ? this.rows.filter(r => normalizeSearchText(`${r.bookingNumber ?? ''} ${r.guestName ?? ''}`).includes(q))
      : this.rows;
    if (this.activeTab !== 'All') return rows;
    return [...rows].sort((a, b) => Number(b.status === 'ManualReview') - Number(a.status === 'ManualReview'));
  }

  onSearch(value: string): void {
    this.searchQuery = value;
  }

  canExpand(row: ListingBanRefund): boolean {
    return !this.isNothingToRefund(row);
  }

  isOpen(row: ListingBanRefund): boolean {
    return this.openIds.has(row.id) && this.canExpand(row);
  }

  toggleRow(row: ListingBanRefund): void {
    if (!this.canExpand(row)) return;
    if (this.openIds.has(row.id)) this.openIds.delete(row.id);
    else this.openIds.add(row.id);
  }

  isRetrying(row: ListingBanRefund): boolean {
    return this.retryingIds.has(row.id) && row.status === 'Pending';
  }

  pillTone(row: ListingBanRefund): string {
    if (this.isNothingToRefund(row)) return '';
    switch (row.status) {
      case 'ManualReview': return 'is-red';
      case 'Pending':      return 'is-amber';
      case 'Succeeded':    return 'is-green';
      default:             return '';
    }
  }

  /** The list and every tab count — the refresh button and after a decision. */
  refreshAll(): void {
    this.load();
    this.loadCounts();
  }

  // ── TAS-2552: where the refund came from ────────────────────────────────

  readonly sourceOptions: SanctionSelectOption[] = [
    { value: '', label: 'd3.banRefunds.source.all' },
    ...REFUND_SOURCES.map(s => ({ value: s, label: `d3.banRefunds.source.option.${s}` })),
  ];
  /** '' = every source. */
  sourceFilter: RefundSource | '' = '';
  /** ?sanctionId= — opened from a sanction's "view refunds"; shown as a removable chip. */
  sanctionIdFilter: number | null = null;
  /** ?accountId= — refunds of one merchant account. */
  accountIdFilter: string | null = null;

  private get filterBase(): RefundListFilters {
    return { source: this.sourceFilter || null, sanctionId: this.sanctionIdFilter, accountId: this.accountIdFilter };
  }

  setSource(value: RefundSource | ''): void {
    if (value === this.sourceFilter) return;
    this.sourceFilter = value;
    this.currentPage = 1;
    this.urlKey = this.keyOf(this.activeTab, 1);
    this.router.navigate([], { relativeTo: this.route, queryParams: { source: value || null, page: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.refreshAll();
  }

  clearSanctionFilter(): void {
    this.sanctionIdFilter = null;
    this.accountIdFilter = null;
    this.currentPage = 1;
    this.urlKey = this.keyOf(this.activeTab, 1);
    this.router.navigate([], { relativeTo: this.route, queryParams: { sanctionId: null, accountId: null, page: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.refreshAll();
  }

  sourceKey(row: ListingBanRefund): string {
    switch (row.source) {
      case 'MerchantSanction': return 'd3.banRefunds.source.merchantSanction';
      case 'ClientSanction':   return 'd3.banRefunds.source.clientSanction';
      default:                 return 'd3.banRefunds.source.listingBan';
    }
  }

  /** The merchant's page runs pageAccessGuard('accounts') — the link shows only when it would open (BUG-4386). */
  readonly canOpenMerchantPage = computed(() =>
    canAccessPage(PAGE_ACCESS.accounts, this.login.permissions(), this.login.sidebar()));

  /** Merchant action → the merchant's page (actions tab). Clients carry no id on the row, so no link. */
  canOpenSourceAccount(row: ListingBanRefund): boolean {
    return row.source === 'MerchantSanction' && !!row.accountId && this.canOpenMerchantPage();
  }

  openSourceAccount(row: ListingBanRefund, event: Event): void {
    event.stopPropagation();
    if (!this.canOpenSourceAccount(row)) return;
    const lang = this.translate.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'account-management', 'review', row.accountId], { queryParams: { tab: 'sanctions' } });
  }

  /** One small request per status (page size 1) — the list endpoint returns only the active tab's total. */
  private loadCounts(): void {
    this.countSubs.forEach(s => s.unsubscribe());
    this.countSubs = this.tabs.map(tab =>
      this.banService.getRefunds({ ...this.filterBase, status: tab.id === 'All' ? null : tab.id }, 1, 1)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: res => { this.counts[tab.id] = res.totalCount; setTimeout(() => this.moveThumb()); },
          error: () => { this.counts[tab.id] = null; },
        })
    );
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / PAGE_SIZE));
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  /**
   * `?bookingNumber=` (+ `?status=`) — opened from a settlement held by this refund (BUG-2205):
   * the matching tab opens and the row is highlighted. No server-side search, so it's matched on the page.
   */
  focusBooking: string | null = null;
  private focusScrolled = false;

  isFocused(row: ListingBanRefund): boolean {
    return !!this.focusBooking && (row.bookingNumber ?? '').trim().toLowerCase() === this.focusBooking.toLowerCase();
  }

  get focusFound(): boolean {
    return this.rows.some(r => this.isFocused(r));
  }

  clearFocus(): void {
    this.focusBooking = null;
    // BUG-3952: ?status= is now the open tab, so it stays — only the highlight goes.
    this.router.navigate([], { relativeTo: this.route, queryParams: { bookingNumber: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private scrollToFocused(): void {
    if (this.focusScrolled || !this.focusFound) return;
    this.focusScrolled = true;
    setTimeout(() => document.querySelector('.br-row.is-focused')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    this.focusBooking = params.get('bookingNumber')?.trim() || null;
    const status = params.get('status')?.trim();
    const tab = this.tabs.find(t => t.id.toLowerCase() === status?.toLowerCase());
    if (tab) this.activeTab = tab.id;
    this.currentPage = this.pageFrom(params);
    this.urlKey = this.keyOf(this.activeTab, this.currentPage);
    const source = REFUND_SOURCES.find(s => s.toLowerCase() === params.get('source')?.trim().toLowerCase());
    if (source) this.sourceFilter = source;
    const sanctionId = Number(params.get('sanctionId'));
    if (Number.isInteger(sanctionId) && sanctionId > 0) this.sanctionIdFilter = sanctionId;
    this.accountIdFilter = params.get('accountId')?.trim() || null;
    this.load();
    this.loadCounts();
    // failureReason comes back localized (Accept-Language), so the rows must be refetched.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
    // BUG-3952: a later query change on this same page (the side menu) moves the tab/page too.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.applyUrl(q));
  }

  /** The tab/page last read from or written to the URL — skips the echo of our own writes. */
  private urlKey = '';

  private keyOf(tab: RefundTab, page: number): string {
    return `${tab}:${page}`;
  }

  private pageFrom(q: ParamMap): number {
    const n = Number(q.get('page'));
    return Number.isInteger(n) && n >= 1 ? n : 1;
  }

  private applyUrl(q: ParamMap): void {
    const status = q.get('status')?.trim().toLowerCase();
    const tab = this.tabs.find(t => t.id.toLowerCase() === status)?.id ?? 'All';
    const page = this.pageFrom(q);
    const key = this.keyOf(tab, page);
    if (key === this.urlKey) return;
    this.urlKey = key;
    this.activeTab = tab;
    this.currentPage = page;
    this.openIds.clear();
    setTimeout(() => this.moveThumb());
    this.load();
  }

  /** The tab (as ?status=, already read on open) and the page go in the URL — defaults stay out. */
  private syncUrl(): void {
    this.urlKey = this.keyOf(this.activeTab, this.currentPage);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        status: this.activeTab === 'All' ? null : this.activeTab,
        page: this.currentPage > 1 ? this.currentPage : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  setTab(tab: RefundTab): void {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true;
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.currentPage = 1;
    this.openIds.clear();
    this.syncUrl();
    setTimeout(() => this.moveThumb());
    this.load();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.syncUrl();
    this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.loadForbidden = false;
    const status = this.activeTab === 'All' ? null : this.activeTab;
    this.loadSub = this.banService.getRefunds({ ...this.filterBase, status }, this.currentPage, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: res => {
          // A page past the end (e.g. an old link): go to the last one.
          if (!res.items.length && res.totalCount > 0 && this.currentPage > Math.ceil(res.totalCount / PAGE_SIZE)) {
            this.currentPage = Math.ceil(res.totalCount / PAGE_SIZE);
            this.syncUrl();
            this.load();
            return;
          }
          this.rows = res.items;
          this.totalCount = res.totalCount;
          this.counts[this.activeTab] = res.totalCount;
          this.loading = false;
          // A row that finished its background attempt is no longer "retrying".
          for (const r of res.items) {
            if (r.status !== 'Pending') this.retryingIds.delete(r.id);
          }
          this.scrollToFocused();
          this.settleActionFocus();
        },
        error: err => {
          // A source the server doesn't know (LISTING_BAN_REFUND_FILTER_SOURCE_INVALID): back to every source.
          if (this.sourceFilter && err?.error?.errorCode === 'LISTING_BAN_REFUND_FILTER_SOURCE_INVALID') {
            this.loading = false;
            this.setSource('');
            return;
          }
          this.rows = [];
          this.loading = false;
          this.loadError = true;
          this.loadForbidden = isForbiddenError(err);
          this.settleActionFocus();
        },
      });
  }

  /** Re-sends the refund to the gateway, so it asks first. The row stays locked until the dialog closes. */
  retry(row: ListingBanRefund): void {
    if (this.busyIds.has(row.id) || this.retryingIds.has(row.id)) return;
    const trigger = captureDialogTrigger();
    this.busyIds.add(row.id);
    this.dialog
      .open<RefundRetryDialogComponent, RefundRetryDialogData, true | undefined>(RefundRetryDialogComponent, {
        width: '480px',
        maxWidth: '95vw',
        panelClass: 'refund-resolve-dialog-panel',
        ariaLabelledBy: 'refund-retry-title',
        // The row's buttons stay disabled until afterClosed, so focus is put back there by hand.
        restoreFocus: false,
        data: { bookingNumber: row.bookingNumber, guestName: row.guestName, amount: this.fmtAmount(row) },
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(confirmed => {
        if (confirmed) {
          // The row stays locked while sending — park focus on the heading meanwhile (BUG-3882).
          this.restoreActionFocus(trigger);
          this.sendRetry(row, trigger);
          return;
        }
        this.busyIds.delete(row.id);
        refocusDialogTrigger(trigger, this.cdr);
      });
  }

  /** One request per confirmation; the backend rejects a second one with REFUND_NOT_IN_MANUAL_REVIEW. */
  private sendRetry(row: ListingBanRefund, trigger: HTMLElement | null): void {
    this.banService.retryRefund(row.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        // Mark it retrying before freeing it, so the buttons never come back in between.
        this.retryingIds.add(row.id);
        this.busyIds.delete(row.id);
        this.replaceRow(updated);
        this.toastr.info(this.translate.instant('d3.banRefunds.toast.retryQueued'));
        this.scheduleRefresh();
        // A retrying row has no buttons any more, so this lands on the heading.
        this.restoreActionFocus(trigger);
      },
      error: err => {
        this.busyIds.delete(row.id);
        this.handleError(err);
        this.restoreActionFocus(trigger);
      },
    });
  }

  /**
   * BUG-1481: the dialog collects how the case was closed (gateway refund or no refund) and sends
   * the request itself, so a rejected amount or note is fixed in place. The row stays locked meanwhile.
   */
  resolve(row: ListingBanRefund): void {
    if (this.busyIds.has(row.id)) return;
    const trigger = captureDialogTrigger();
    this.busyIds.add(row.id);
    const currencyLabel = this.isSar(row) ? this.translate.instant('d3.banRefunds.currencySar') : (row.currencyCode ?? '');
    this.dialog
      .open<RefundResolveDialogComponent, RefundResolveDialogData, RefundResolveResult | undefined>(RefundResolveDialogComponent, {
        width: '480px',
        maxWidth: '95vw',
        panelClass: 'refund-resolve-dialog-panel',
        ariaLabelledBy: 'refund-resolve-title',
        restoreFocus: false,
        data: { row, currencyLabel },
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        this.busyIds.delete(row.id);
        if (!result) {
          refocusDialogTrigger(trigger, this.cdr);
          return;
        }
        if (result.kind === 'stale') {
          this.toastr.error(result.message);
          this.load();
        } else {
          this.toastr.success(this.translate.instant('d3.banRefunds.toast.resolved'));
          this.refreshAll();
        }
        this.restoreActionFocus(trigger);
      });
  }

  /**
   * BUG-3882: after a confirmed action focus goes back to the row's button, or to the list heading
   * when that row is locked or gone. If the action started a reload, it is checked again once the
   * new rows have rendered (the row may disappear then).
   */
  private restoreActionFocus(trigger: HTMLElement | null): void {
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
    if (this.loading) this.focusAfterLoad = trigger;
  }

  private settleActionFocus(): void {
    if (this.focusAfterLoad === undefined || this.loading) return;
    const trigger = this.focusAfterLoad;
    this.focusAfterLoad = undefined;
    refocusTriggerOr(trigger, this.cdr, this.listHeading()?.nativeElement);
  }

  // ── How a Resolved refund was closed (BUG-1481) ─────────────────────────

  /** Rows from before BUG-1481 carry none of the fields — nothing extra to show for them. */
  hasResolutionMethod(row: ListingBanRefund): boolean {
    return row.resolvedWithoutRefund !== undefined && row.resolvedWithoutRefund !== null;
  }

  resolutionMethodKey(row: ListingBanRefund): string {
    return row.resolvedWithoutRefund ? 'd3.banRefunds.resolution.withoutRefund' : 'd3.banRefunds.resolution.viaGateway';
  }

  /** "WalletCredit" → its label; an unknown name is shown as sent. */
  noRefundReasonLabel(row: ListingBanRefund): string | null {
    const name = row.noRefundReasonCategory;
    if (!name) return null;
    const opt = NO_REFUND_REASON_OPTIONS.find(o => o.name === name);
    return opt ? this.translate.instant(opt.labelKey) : String(name);
  }

  /** Check back once the background attempt has had time to run; one pending refresh covers every retry. */
  private scheduleRefresh(): void {
    this.refreshSub?.unsubscribe();
    this.refreshSub = timer(RETRY_REFRESH_DELAY_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshAll());
  }

  private replaceRow(updated: ListingBanRefund): void {
    this.rows = this.rows.map(r => (r.id === updated.id ? { ...r, ...updated } : r));
  }

  private handleError(err: HttpErrorResponse): void {
    const key = ERROR_KEYS[err?.error?.errorCode ?? ''];
    if (key) {
      this.toastr.error(this.translate.instant(key));
      this.load();
      return;
    }
    const validationMessage: string | undefined = err?.error?.errors?.[0]?.message;
    if (err?.status === 400 && validationMessage) {
      this.toastr.error(validationMessage);
      return;
    }
    const transport = transportErrorMessage(err, this.translate);
    if (transport) {
      this.toastr.error(transport);
      return;
    }
    const fallback = err?.status === 403
      ? 'd3.listingBan.errors.forbidden'
      : err?.status === 0 || err?.status >= 500
        ? 'd3.listingBan.errors.serviceUnavailable'
        : 'd3.toast.errorOp';
    this.toastr.error(this.translate.instant(fallback));
  }

  /** Rows whose technical details are expanded. */
  expandedErrorIds = new Set<number>();

  toggleError(id: number): void {
    if (this.expandedErrorIds.has(id)) this.expandedErrorIds.delete(id);
    else this.expandedErrorIds.add(id);
  }

  /** Legacy rows for unpaid bookings: "Succeeded" with nothing actually refunded. */
  isNothingToRefund(row: ListingBanRefund): boolean {
    return row.status === 'Succeeded' && !row.amount;
  }

  statusMeta(row: ListingBanRefund) {
    if (this.isNothingToRefund(row)) return { key: 'd3.banRefunds.status.nothingToRefund', cls: 'st-neutral' };
    return STATUS_META[row.status] ?? { key: row.status, cls: 'st-neutral' };
  }

  /** "Lamira Villas" — falls back to "Building #4" when the name is missing. */
  propertyLabel(row: ListingBanRefund): string | null {
    if (row.propertyName?.trim()) return row.propertyName;
    return row.propertyId ? this.translate.instant('d3.banRefunds.table.property', { id: row.propertyId }) : null;
  }

  /** "Unit 444" — falls back to "Unit #27" when the number is missing. */
  unitLabel(row: ListingBanRefund): string | null {
    if (row.unitNumber?.trim()) return this.translate.instant('d3.banRefunds.table.unitNumber', { number: row.unitNumber });
    return row.unitId ? this.translate.instant('d3.banRefunds.table.unit', { id: row.unitId }) : null;
  }

  /** Readable failure reason: the backend's localized text, else ours by code, else nothing. */
  failureLabel(row: ListingBanRefund): string | null {
    if (row.failureReason?.trim()) return row.failureReason;
    const key = FAILURE_REASON_KEYS[row.failureReasonCode ?? ''];
    if (key) return this.translate.instant(key);
    return row.failureReasonCode ? this.translate.instant(FAILURE_REASON_KEYS['UNKNOWN']) : null;
  }

  fmtDate(iso: string | null): string {
    return formatApiDateLocal(iso, this.translate.currentLang, true) ?? '—';
  }

  fmt(n: number): string {
    return formatLocalizedNumber(n, this.translate.currentLang);
  }

  /** Number only — the table renders the riyal symbol next to it (see `isSar`). */
  fmtAmountValue(row: ListingBanRefund): string {
    return formatSarAmount(row.amount ?? 0, this.translate.currentLang);
  }

  /** Plain-text amount for places that can't show the icon (e.g. the resolve dialog copy). */
  fmtAmount(row: ListingBanRefund): string {
    const amount = this.fmtAmountValue(row);
    if (!row.currencyCode) return amount;
    const currency = this.isSar(row) ? this.translate.instant('d3.banRefunds.currencySar') : row.currencyCode;
    return `${amount} ${currency}`;
  }

  isSar(row: ListingBanRefund): boolean {
    return !row.currencyCode || row.currencyCode.toUpperCase() === 'SAR';
  }

  get currencyIconSrc(): string {
    return this.translate.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconEn(): boolean {
    return this.translate.currentLang === 'en';
  }
}
