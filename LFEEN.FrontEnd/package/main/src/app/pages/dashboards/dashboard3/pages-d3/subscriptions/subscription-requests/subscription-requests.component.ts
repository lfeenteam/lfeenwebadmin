import { Component, DestroyRef, ElementRef, HostListener, NgZone, OnInit, QueryList, ViewChildren, afterNextRender, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, catchError, filter, forkJoin, map, of, switchMap } from 'rxjs';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { BreakpointObserver } from '@angular/cdk/layout';
import { getVisiblePages, getCompactVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { formatApiDateLocal, parseApiUtc } from 'src/app/utils/date-format.util';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { SubscriptionCatalogItem, SubscriptionOrder, SubscriptionOrderStatus } from '../interfaces/subscription.model';
import { resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { RequestDetailDrawerComponent } from './request-detail-drawer/request-detail-drawer.component';
import { orderStatusKind, OrderStatusKind } from './request-status.util';
import { serviceVisual } from '../interfaces/service-visual.util';
import { appLocale, formatSarAmount } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { ShellScrollRestorationService } from 'src/app/pages/dashboards/dashboard3/services/shell-scroll-restoration.service';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

type RequestTab = 'all' | 'pending' | 'succeeded' | 'cancelled' | 'failed';

interface RequestService {
  name: string;
  logoUrl: string | null;
  icon: string;
}

interface RequestRow {
  order: SubscriptionOrder;
  merchantName: string;
  services: RequestService[];
  requestedAt: Date | null;
  kind: OrderStatusKind;
}

const PAGE_SIZE = 10;
const MAX_SERVICE_ICONS = 3;
/** Looking an order up by id (there's no GET /requests/{id}): pages of this size, at most this many. */
const LOOKUP_PAGE_SIZE = 50;
const LOOKUP_MAX_PAGES = 20;

const STATUS_BY_TAB: Record<RequestTab, SubscriptionOrderStatus | undefined> = {
  all: undefined,
  pending: 'Pending',
  succeeded: 'Succeeded',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

/**
 * Read-only order history (GET /requests). Orders activate on payment — there's no admin
 * review. The server paginates and filters by status: each tab or page change loads one page.
 */
@Component({
  selector: 'app-subscription-requests',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, RequestDetailDrawerComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './subscription-requests.component.html',
  styleUrls: ['./subscription-requests.component.scss', './subscription-requests-layout.scss']
})
export class SubscriptionRequestsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private service = inject(SubscriptionsService);
  private breakpoints = inject(BreakpointObserver);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  /** The d3 shell's scroller; optional so the page still works (and tests) outside the shell. */
  private readonly shellScroll = inject(ShellScrollRestorationService, { optional: true });

  /** Phone width (same 576px breakpoint as the card layout): the pager shows fewer numbers. */
  private compactPager = false;

  readonly maxServiceIcons = MAX_SERVICE_ICONS;

  loading = true;
  loadError = false;
  activeTab: RequestTab = 'all';
  currentPage = 1;

  /** The current page's orders, in the server's order (newest first). */
  rows: RequestRow[] = [];
  private orders: SubscriptionOrder[] = [];
  totalCount = 0;
  totalPages = 1;
  /** Orders still waiting on payment, across every page (fetched separately);
   *  null until loaded or when the count failed — shown as "—", never a false 0. */
  pendingCount: number | null = null;
  /** Logos and both-language names; the order's own serviceName is always Arabic. */
  catalogById = new Map<number, SubscriptionCatalogItem>();
  /** Logo URLs that failed to load — shown as the fallback icon instead of a broken image. */
  readonly brokenLogos = new Set<string>();
  private listRequest?: Subscription;
  private pendingRequest?: Subscription;

  selectedOrder: SubscriptionOrder | null = null;

  readonly tabs: { value: RequestTab; labelKey: string }[] = [
    { value: 'all', labelKey: 'd3.subscriptionRequests.tabs.all' },
    { value: 'pending', labelKey: 'd3.subscriptionRequests.tabs.pending' },
    { value: 'succeeded', labelKey: 'd3.subscriptionRequests.tabs.succeeded' },
    { value: 'cancelled', labelKey: 'd3.subscriptionRequests.tabs.cancelled' },
    { value: 'failed', labelKey: 'd3.subscriptionRequests.tabs.failed' },
  ];

  ngOnInit(): void {
    this.breakpoints.observe('(max-width: 576px)')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => this.compactPager = state.matches);

    // The catalog supplies service logos and names — the list still works without it.
    this.service.getCatalog()
      .pipe(catchError(() => of([] as SubscriptionCatalogItem[])), takeUntilDestroyed(this.destroyRef))
      .subscribe(catalog => {
        this.catalogById = new Map(catalog.map(c => [c.id, c]));
        this.rebuildRows();
      });
    // BUG-3952: the tab and page live in the URL so a copied link opens on them. Followed (not
    // read once) since the side menu reuses this page when only the query changes; the first
    // emission (synchronous) sets the state and makes the first load.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.applyUrl(q));
    this.loadPendingCount();
    this.loadTabCounts();

    // Service names are picked per language when the rows are built.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.rebuildRows());

    // ?id=<orderId> (the header search, TAS-2999) opens that order's details over the list.
    this.route.queryParamMap
      .pipe(
        map(p => p.get('id')?.trim() || ''),
        filter(id => !!id),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(id => this.openById(id));
  }

  /** Finds the order through the list (newest first) and opens it; the param is dropped once read. */
  private openById(orderId: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { id: null }, queryParamsHandling: 'merge', replaceUrl: true });
    const wanted = orderId.toLowerCase();
    const loaded = this.orders.find(o => String(o.orderId).toLowerCase() === wanted);
    if (loaded) {
      this.selectedOrder = loaded;
      return;
    }
    const find = (page: number): Observable<SubscriptionOrder | null> =>
      this.service.getRequests({ pageNumber: page, pageSize: LOOKUP_PAGE_SIZE }).pipe(
        switchMap(res => {
          const hit = res.data.find(o => String(o.orderId).toLowerCase() === wanted);
          if (hit) return of(hit);
          return page < Math.min(res.totalPages, LOOKUP_MAX_PAGES) ? find(page + 1) : of(null);
        }),
      );
    find(1).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: order => {
        if (order) this.selectedOrder = order;
        else this.toastr.error(this.translate.instant('d3.globalSearch.itemNotFound'));
      },
      error: err => this.toastr.error(resolveSubscriptionError(err, this.translate)),
    });
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  /** Accessible name of the riyal icon — the icon is always the riyal glyph, so name it per UI language (BUG-4379). */
  get currencyIconAlt(): string {
    return this.currentLang === 'en' ? 'SAR' : 'ريال سعودي';
  }

  get currencyIconEn(): boolean {
    return this.currentLang === 'en';
  }

  get visiblePages(): (number | '...')[] {
    return this.compactPager
      ? getCompactVisiblePages(this.currentPage, this.totalPages)
      : getVisiblePages(this.currentPage, this.totalPages);
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  // Known statuses use our own labels (the backend's statusLabel isn't localized);
  // anything else falls back to what the backend sent.
  statusLabel(row: RequestRow): string {
    return row.kind === 'other'
      ? (row.order.statusLabel || row.order.status || '-')
      : this.translate.instant(`d3.subscriptionRequests.tabs.${row.kind}`);
  }

  /** Names of the services counted by "+N": every service after the first, whose name is shown (BUG-4058). */
  moreServicesTooltip(row: RequestRow): string {
    return row.services.slice(1).map(s => s.name).join('\n');
  }

  fmtAmount(value: number): string {
    return formatSarAmount(value, this.currentLang);
  }

  formatDate(row: RequestRow): string {
    return formatApiDateLocal(row.order.requestedAt, this.currentLang) ?? '-';
  }

  /** Loads the current page of the active tab; a newer call cancels one still in flight. */
  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    const query = { status: STATUS_BY_TAB[this.activeTab], pageNumber: this.currentPage, pageSize: PAGE_SIZE };
    this.listRequest = this.service.getRequests(query).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.totalCount = page.totalCount;
        this.totalPages = Math.max(1, page.totalPages);
        // The page we asked for no longer exists (orders dropped out) — go to the last one.
        if (!page.data.length && this.totalCount > 0 && this.currentPage > this.totalPages) {
          this.currentPage = this.totalPages;
          this.syncUrl();
          this.load();
          return;
        }
        this.orders = page.data;
        this.loading = false;
        this.rebuildRows();
        // The pending badge counts every page, so the "pending" tab's own total keeps it fresh.
        if (this.activeTab === 'pending') this.pendingCount = this.totalCount;
      },
      error: err => {
        this.orders = [];
        this.rows = [];
        this.totalCount = 0;
        this.totalPages = 1;
        this.loading = false;
        this.loadError = true;
        this.toastr.error(resolveSubscriptionError(err, this.translate));
      },
    });
  }

  /** Only totalCount is needed, so a single-row page is enough. */
  private loadPendingCount(): void {
    this.pendingRequest?.unsubscribe();
    this.pendingRequest = this.service.getRequests({ status: 'Pending', pageNumber: 1, pageSize: 1 })
      .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe(page => {
        this.pendingCount = page ? page.totalCount : null;
      });
  }

  reload(): void {
    this.load();
    this.loadPendingCount();
    this.loadTabCounts();
  }

  /** The tab/page last read from or written to the URL — skips the echo of our own writes. */
  private urlKey = '';

  private applyUrl(q: ParamMap): void {
    const t = q.get('tab');
    const tab = this.tabs.find(x => x.value === t)?.value ?? 'all';
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    const key = `${tab}:${page}`;
    if (key === this.urlKey) return;
    const tabChanged = tab !== this.activeTab;
    this.urlKey = key;
    this.activeTab = tab;
    this.currentPage = page;
    this.load();
    if (tabChanged) setTimeout(() => this.moveThumb());
  }

  /** Writes the tab and page to the URL — defaults stay out of it. */
  private syncUrl(): void {
    this.urlKey = `${this.activeTab}:${this.currentPage}`;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        tab: this.activeTab === 'all' ? null : this.activeTab,
        page: this.currentPage > 1 ? this.currentPage : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  setTab(tab: RequestTab): void {
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.currentPage = 1;
    this.syncUrl();
    this.load();
    this.thumbReady = true;
    setTimeout(() => this.moveThumb());
  }

  // ── Layout helpers (display only) ──

  /** Orders per tab (pending comes from pendingCount); null until loaded or when a count failed. */
  tabCounts: Partial<Record<RequestTab, number | null>> = {};
  private countsRequest?: Subscription;

  /** One single-row page per status, read for its totalCount — the same way pendingCount is loaded. */
  private loadTabCounts(): void {
    this.countsRequest?.unsubscribe();
    const total = (status?: SubscriptionOrderStatus) =>
      this.service.getRequests({ status, pageNumber: 1, pageSize: 1 }).pipe(map(p => p.totalCount as number | null), catchError(() => of(null)));
    this.countsRequest = forkJoin({
      all: total(undefined),
      succeeded: total('Succeeded'),
      cancelled: total('Cancelled'),
      failed: total('Failed'),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(c => (this.tabCounts = c));
  }

  tabCount(tab: RequestTab): number | null {
    return tab === 'pending' ? this.pendingCount : this.tabCounts[tab] ?? null;
  }

  initials(name: string): string {
    return nameInitials(name, { fallback: '-' });
  }

  /** A short reference for the order: the first block of its id. */
  shortRef(row: RequestRow): string {
    return `#${`${row.order.orderId ?? ''}`.split('-')[0].slice(0, 8).toUpperCase()}`;
  }

  formatTime(row: RequestRow): string {
    return row.requestedAt?.toLocaleTimeString(appLocale(this.currentLang), { hour: 'numeric', minute: '2-digit' }) ?? '';
  }

  isFree(row: RequestRow): boolean {
    return row.order.totalAmount === 0 && !!row.order.items.length && row.order.items[0].billingModel === 'Free';
  }

  /** BUG-3923: the order has at least one free-trial line (a Paid service at 0 for now). */
  hasTrial(row: RequestRow): boolean {
    return row.order.items.some(i => i.isTrial === true);
  }

  // Sliding tab thumb (same pattern as the other redesigned pages)
  private readonly zone = inject(NgZone);
  @ViewChildren('tabBtn') private tabBtns?: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  thumbReady = false;
  private tabsObserver?: ResizeObserver;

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

  private rebuildRows(): void {
    this.rows = this.orders.map(o => this.toRow(o));
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.syncUrl();
    this.shellScroll?.scrollToTop();
    this.load();
  }

  openDetail(row: RequestRow): void {
    this.selectedOrder = row.order;
  }

  private toRow(order: SubscriptionOrder): RequestRow {
    const seen = new Set<number>();
    const services: RequestService[] = [];
    for (const item of order.items ?? []) {
      if (seen.has(item.subscriptionServiceId)) continue;
      seen.add(item.subscriptionServiceId);
      const catalogItem = this.catalogById.get(item.subscriptionServiceId);
      const catalogName = catalogItem ? (this.currentLang === 'en' ? catalogItem.nameEn : catalogItem.nameAr) : null;
      services.push({
        name: catalogName || item.serviceName,
        logoUrl: catalogItem?.logoUrl ?? null,
        icon: serviceVisual(item.serviceKey).icon,
      });
    }
    return {
      order,
      merchantName: order.merchantName?.trim() || '-',
      services,
      requestedAt: parseApiUtc(order.requestedAt),
      kind: orderStatusKind(order.status),
    };
  }
}
