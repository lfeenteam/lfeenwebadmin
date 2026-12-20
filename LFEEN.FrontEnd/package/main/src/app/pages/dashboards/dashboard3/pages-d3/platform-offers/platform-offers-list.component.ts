import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, QueryList, ViewChildren, afterNextRender, computed, inject, signal, DestroyRef, NgZone } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterModule } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject, catchError, debounceTime, distinctUntilChanged, map, of, switchMap, takeUntil, tap } from 'rxjs';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { MaterialModule } from 'src/app/material.module';
import { MatDialog } from '@angular/material/dialog';
import { CoreService } from 'src/app/services/core.service';
import { OfferConfirmDialogComponent } from './components/offer-confirm-dialog/offer-confirm-dialog.component';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { actionErrorMessage, extractApiErrorMessage, extractApiFieldErrors, isRecordGoneError } from '../../utils/api-error.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import {
  OfferTriggerType,
  PlatformOfferListItem,
} from './interfaces/platform-offer.model';
import { PlatformOffersService } from './services/platform-offers.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { PermissionService } from '../../services/permission.service';
import { canToggleActive } from 'src/app/guards/page-access';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { CopyService } from '../../services/copy.service';
import { offerPeriodLabel, offerPeriodPct } from './platform-offer-period';
import {
  DiscountRangeError,
  OffersListState,
  discountRangeError,
  discountValueError,
  offersListKey,
  offersListParams,
  readOffersListState,
} from './platform-offers-list-state';
import { NumericInputDirective } from '../../directives/numeric-input.directive';
import { rememberListQuery } from '../../utils/list-query-memory';

/** Why the list wasn't loaded for the discount range: our own check (key) or the API's 400 (text). */
type RangeProblem = { key: string; text?: undefined } | { text: string; key?: undefined };

@Component({
  selector: 'app-platform-offers-list',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    TranslateModule,
    TablerIconsModule,
    DashboardLoadingComponent,
    DashboardEmptyComponent,
    MaterialModule,
    AppPluralPipe,
    NumericInputDirective
  ],
  templateUrl: './platform-offers-list.component.html',
  styleUrls: ['./platform-offers.component.scss', './platform-offers-layout.scss'],
})
export class PlatformOffersListComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private service = inject(PlatformOffersService);
  private core = inject(CoreService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private rowLinks = inject(RowLinkService);
  /** BUG-4081: key of the filters last read from / written to the URL. */
  private urlKey: string | null = null;
  private dialog = inject(MatDialog);
  private perms = inject(PermissionService);
  /**
   * BUG-2739 / BUG-4090: each action shows only with its own permission — the API
   * checks PlatformOffers.Create / Update / Delete / Activate / Deactivate separately.
   */
  readonly can = computed(() => this.perms.actions('platformoffers'));
  /**
   * The activate/deactivate item for an offer in its current state.
   * BUG-4121: never for an expired offer — same rule as the detail page.
   */
  canToggle(item: PlatformOfferListItem): boolean {
    return !item.isExpired && canToggleActive(this.can(), item.isActive);
  }
  private search$ = new Subject<string>();
  // Every search/filter/page/refresh load goes through here; switchMap cancels the in-flight
  // request so a slow stale response can never overwrite the latest results.
  private load$ = new Subject<void>();
  private destroy$ = new Subject<void>();
  dir = computed(() => this.core.getOptionsSignal()().dir);
  items = signal<PlatformOfferListItem[]>([]);
  loading = signal(false);
  error = signal('');
  /**
   * BUG-3966: set when the discount range is invalid (negative, too large, min > max). The
   * list then says what is wrong and offers to clear the range, instead of the generic
   * "couldn't load" with a retry that would fail again with the same values.
   */
  rangeProblem = signal<RangeProblem | null>(null);
  /** Whether the list on screen was loaded with a search/filter (decides the empty message). */
  hasFilters = signal(false);
  busyId = signal<number | null>(null);
  /** BUG-4068: banner URLs that failed to load show the no-banner placeholder instead of a broken image.
   *  Keyed by URL, so a replaced banner is tried again. */
  private brokenBanners = signal<ReadonlySet<string>>(new Set());
  search = '';
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  triggerType = '';
  offerStatus = '';
  minDiscount?: number;
  maxDiscount?: number;
  startDateFrom = '';
  startDateTo = '';
  page = signal(1);
  pageSize = 20;
  total = signal(0);
  pages = signal(1);
  // ── Layout state (display only) ──

  readonly statusTabs = ['', 'active', 'scheduled', 'expired', 'inactive'] as const;
  readonly statusParts = ['active', 'scheduled', 'expired', 'inactive'] as const;
  /** Total per status (one page-size-1 request each; "inactive" = stopped by hand, not yet expired). */
  counts = signal<Record<string, number | null>>({ all: null, active: null, scheduled: null, expired: null, inactive: null });

  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;

  hasBanner(item: PlatformOfferListItem): boolean {
    return !!item.banner && !this.brokenBanners().has(item.banner);
  }

  onBannerError(item: PlatformOfferListItem): void {
    const url = item.banner;
    if (!url || this.brokenBanners().has(url)) return;
    this.brokenBanners.update((s) => new Set(s).add(url));
  }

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
  moveThumb() {
    const btn = this.tabBtns?.find(b => (b.nativeElement.dataset['tab'] ?? '') === this.offerStatus)?.nativeElement;
    if (!btn) return;
    const first = !this.thumb;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
    if (first) {
      // Tab widths change once the web font is in: measure again (still without sliding).
      document.fonts?.ready.then(() => this.moveThumb());
    }
  }

  loadCounts() {
    for (const s of this.statusTabs) {
      this.service.list({ offerStatus: s || undefined, pageNumber: 1, pageSize: 1 }).subscribe({
        next: r => { this.counts.update(c => ({ ...c, [s || 'all']: r.totalCount ?? 0 })); setTimeout(() => this.moveThumb()); },
        error: () => this.counts.update(c => ({ ...c, [s || 'all']: null })),
      });
    }
  }

  setStatus(s: string) {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true;
    if (s === this.offerStatus) return;
    this.offerStatus = s;
    setTimeout(() => this.moveThumb());
    this.apply();
  }

  setTrigger(t: string) {
    if (t === this.triggerType) return;
    this.triggerType = t;
    this.apply();
  }

  get hasRange(): boolean {
    const set = (v: number | null | undefined) => v !== undefined && v !== null && `${v}` !== '';
    return set(this.minDiscount) || set(this.maxDiscount);
  }

  /** BUG-3966: what is wrong with the typed range right now (shown under the inputs as you type). */
  get rangeIssue(): DiscountRangeError | null {
    return discountRangeError(this.minDiscount, this.maxDiscount);
  }

  get minInvalid(): boolean {
    return !!discountValueError(this.minDiscount) || this.rangeIssue === 'minGtMax';
  }

  get maxInvalid(): boolean {
    return !!discountValueError(this.maxDiscount) || this.rangeIssue === 'minGtMax';
  }

  rangeErrorKey(issue: DiscountRangeError): string {
    return `d3.platformOffers.rangeErrors.${issue}`;
  }

  /** Empties only the discount range (the other filters stay) and reloads. */
  clearRange() {
    this.minDiscount = undefined;
    this.maxDiscount = undefined;
    this.apply();
  }

  /**
   * The API's 400 for the discount filter (OFFER_FILTER_DISCOUNT_* or a minDiscount/maxDiscount
   * field error), as the text to show — or null for any other failure, which keeps the
   * generic error. A field error from model binding has no localized text, so ours is used.
   */
  private apiRangeProblem(err: any): RangeProblem | null {
    if (err?.status !== 400) return null;
    const body = err.error ?? {};
    const list: any[] = Array.isArray(body.errors) ? body.errors : [];
    const codes = [body.errorCode, body.code, ...list.flatMap((e) => [e?.code, e?.errorCode])]
      .map((c) => String(c ?? ''));
    const field = extractApiFieldErrors(err).find((f) => f.field === 'mindiscount' || f.field === 'maxdiscount');
    if (!field && !codes.some((c) => c.startsWith('OFFER_FILTER_DISCOUNT'))) return null;
    const text = field ? field.message : extractApiErrorMessage(err, '');
    return text ? { text } : { key: 'd3.platformOffers.rangeErrors.invalid' };
  }

  get currencyIconSrc(): string {
    return this.dir() === 'ltr' ? './assets/images/logos/saudi-riyal-en.svg' : './assets/images/logos/saudi-riyal.svg';
  }

  copyCode(code: string) {
    this.copier.copy(code, { successKey: 'd3.platformOffers.layout.codeCopied' });
  }

  /** How far through its period the offer is (0–100), in Saudi calendar days (BUG-4185). */
  periodPct(item: PlatformOfferListItem): number {
    return offerPeriodPct(item);
  }

  /** "12 days left" / "Starts in 3 days" / "Ended" / "Stopped" — the end day counts until midnight Riyadh. */
  periodLabel(item: PlatformOfferListItem): string {
    const p = offerPeriodLabel(item);
    const key = `d3.platformOffers.layout.${p.key}`;
    return 'count' in p ? translatePlural(this.translate, key, p.count) : this.translate.instant(key);
  }

  ngOnInit() {
    this.loadCounts();
    this.load$
      .pipe(
        tap(() => {
          this.loading.set(true);
          this.error.set('');
          this.rangeProblem.set(null);
          this.hasFilters.set(this.filtersActive);
        }),
        // Filters are read inside switchMap so each request uses the latest values.
        switchMap(() => {
          // BUG-3966: a range the API would reject is never sent. Going through switchMap
          // still cancels an older in-flight request, so it can't overwrite this state.
          const issue = discountRangeError(this.minDiscount, this.maxDiscount);
          if (issue) return of({ ok: false as const, range: { key: this.rangeErrorKey(issue) } as RangeProblem });
          return this.service
            .list({
              search: this.search.trim() || undefined,
              triggerType: (this.triggerType as OfferTriggerType) || undefined,
              offerStatus: this.offerStatus || undefined,
              minDiscount: this.minDiscount,
              maxDiscount: this.maxDiscount,
              startDateFrom: this.startDateFrom || undefined,
              startDateTo: this.startDateTo || undefined,
              pageNumber: this.page(),
              pageSize: this.pageSize,
            })
            .pipe(
              map((r) => ({ ok: true as const, r })),
              // Caught on the inner request so a failure doesn't end the load stream.
              catchError((err) => of({ ok: false as const, range: this.apiRangeProblem(err) })),
            );
        }),
        takeUntil(this.destroy$),
      )
      .subscribe((res) => {
        if (res.ok) {
          this.items.set(res.r.data || []);
          this.total.set(res.r.totalCount || 0);
          this.pages.set(Math.max(1, res.r.totalPages || 1));
        } else if (res.range) {
          this.rangeProblem.set(res.range);
        } else {
          // The list's own error state only ever shows the localized fallback text — the
          // raw backend/network message (e.g. an infra-level "API request failed.") is a
          // debugging detail, not something to surface on this page.
          this.error.set(this.translate.instant('d3.platformOffers.errors.load'));
        }
        this.loading.set(false);
      });
    this.search$
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(() => {
        this.page.set(1);
        this.syncUrl();
        this.load();
      });
    // BUG-4081: the filters live in the URL, so Back from an offer restores them. The first
    // emission is the initial load (with the URL's filters, or none).
    this.route.queryParamMap
      .pipe(takeUntil(this.destroy$))
      .subscribe((q) => this.applyUrl(q));
  }

  private get urlState(): OffersListState {
    return {
      status: this.offerStatus,
      trigger: this.triggerType as OffersListState['trigger'],
      search: this.search,
      min: this.minDiscount ?? undefined,
      max: this.maxDiscount ?? undefined,
      page: this.page(),
    };
  }

  /** Loads the list for filters found in the URL (first open, Back, or an edited address). */
  private applyUrl(q: ParamMap) {
    const s = readOffersListState(q);
    // BUG-4392: every URL change (ours included) is the list's current view — the offer
    // details breadcrumb returns to it. Before the early return, so a first open on «All»
    // replaces filters left from an earlier visit.
    rememberListQuery('platform-offers', offersListParams(s));
    const key = offersListKey(s);
    // Our own URL write: the list was already loaded by the action that made it.
    if (key === this.urlKey) return;
    this.urlKey = key;
    const statusChanged = s.status !== this.offerStatus;
    this.offerStatus = s.status;
    this.triggerType = s.trigger;
    this.search = s.search;
    this.minDiscount = s.min;
    this.maxDiscount = s.max;
    this.page.set(s.page);
    if (statusChanged) setTimeout(() => this.moveThumb());
    this.load();
  }

  /** Writes the current filters to the URL without adding a history entry. */
  private syncUrl() {
    const s = this.urlState;
    this.urlKey = offersListKey(s);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: offersListParams(s),
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }
  onSearch(v: string) {
    v = clampSearch(v);
    this.search = v;
    this.search$.next(v.trim());
  }
  /**
   * BUG-4280: mat-menu only focuses mat-menu-item children, so on open focus stayed on the
   * «قيمة الخصم» button and the first Tab closed the panel. Move it to «أقل خصم» once the
   * menu has run its own first-item focus.
   */
  focusRangeMin(input: HTMLInputElement) {
    setTimeout(() => input.focus());
  }
  /**
   * Keys typed in the discount-range inputs must not reach mat-menu, whose key manager would
   * swallow arrows/Home/End and close the menu on any Tab. Tab / Shift+Tab move between the
   * inputs and wrap, so the panel keeps focus (BUG-4280); Escape still reaches mat-menu, which
   * closes the panel and returns focus to the «قيمة الخصم» button.
   */
  rangeKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') return;
    if (e.key === 'Tab') {
      const inputs = Array.from((e.currentTarget as HTMLElement).querySelectorAll('input'));
      if (inputs.length) {
        e.preventDefault();
        const at = inputs.indexOf(e.target as HTMLInputElement);
        const step = e.shiftKey ? -1 : 1;
        const next = at < 0 ? (e.shiftKey ? inputs.length - 1 : 0) : (at + step + inputs.length) % inputs.length;
        inputs[next].focus();
      }
    }
    e.stopPropagation();
  }
  apply() {
    this.page.set(1);
    this.syncUrl();
    this.load();
  }
  reset() {
    const hadSearch = !!this.search.trim();
    this.search = '';
    this.triggerType = '';
    this.offerStatus = '';
    setTimeout(() => this.moveThumb());
    this.minDiscount = undefined;
    this.maxDiscount = undefined;
    this.startDateFrom = '';
    this.startDateTo = '';
    // Go through the search stream when it had a value, so it forgets the old term
    // (otherwise typing the same term again is swallowed by distinctUntilChanged).
    if (hadSearch) this.search$.next('');
    else this.apply();
  }
  private get filtersActive(): boolean {
    const hasNumber = (v: number | null | undefined) => v !== undefined && v !== null && `${v}` !== '';
    return !!(
      this.search.trim() || this.triggerType || this.offerStatus ||
      hasNumber(this.minDiscount) || hasNumber(this.maxDiscount) ||
      this.startDateFrom || this.startDateTo
    );
  }
  load() {
    this.load$.next();
  }
  goto(p: number) {
    if (p > 0 && p <= this.pages() && p !== this.page()) {
      this.page.set(p);
      this.syncUrl();
      this.load();
    }
  }
  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page(), this.pages());
  }
  status(item: PlatformOfferListItem) {
    if (item.isExpired) return 'expired';
    if (!item.isActive) return 'inactive';
    return item.statusEn?.trim().toLowerCase() === 'scheduled'
      ? 'scheduled'
      : 'active';
  }
  discount(item: PlatformOfferListItem) {
    return item.discountType === 'Percentage'
      ? `${item.discountValue}%`
      : item.discountValue.toLocaleString(appLocale(this.dir() === 'rtl' ? 'ar' : 'en'));
  }
  /**
   * Offer dates are wall-clock values stored as UTC ("2026-09-16T00:00:00Z" = 16 Sep), so they
   * are shown in UTC like the detail page — in the device's zone a device behind UTC shows
   * the day before (BUG-4047).
   */
  formatListDate(value?: string | null): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat(appLocale(this.dir() === 'rtl' ? 'ar' : 'en'), {
      day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
    }).format(date);
  }
  enumLabel(value: string): string {
    return this.translate.instant(`d3.platformOffers.enums.${value}`);
  }
  toggle(item: PlatformOfferListItem) {
    if (!this.canToggle(item)) return;
    const activating = !item.isActive;
    const ref = this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: activating ? 'd3.platformOffers.confirm.activateTitle' : 'd3.platformOffers.confirm.deactivateTitle',
        message: activating ? 'd3.platformOffers.confirm.activateMessage' : 'd3.platformOffers.confirm.deactivateMessage',
        confirmLabel: activating ? 'd3.platformOffers.confirm.activateAction' : 'd3.platformOffers.confirm.deactivateAction',
        icon: activating ? 'player-play' : 'player-pause',
        tone: activating ? 'success' : 'warning',
      },
    });
    ref.afterClosed().subscribe((confirmed) => {
      if (confirmed) this.changeStatus(item);
    });
  }
  private changeStatus(item: PlatformOfferListItem) {
    this.busyId.set(item.id);
    this.service.setActive(item.id, !item.isActive).subscribe({
      next: () => {
        this.busyId.set(null);
        this.load();
        this.loadCounts();
        this.toastr.success(this.translate.instant('d3.platformOffers.saved'));
      },
      error: (e) => this.onActionError(e),
    });
  }
  /** Shared by toggle and delete. */
  private onActionError(e: unknown) {
    this.busyId.set(null);
    // BUG-4375: deleted from another tab — refresh so the row and the counters catch up.
    if (isRecordGoneError(e)) {
      this.toastr.error(this.translate.instant('d3.platformOffers.gone'));
      this.load();
      this.loadCounts();
      return;
    }
    // BUG-3836: a 403 without a message reads "no permission".
    this.toastr.error(actionErrorMessage(e, this.translate, 'd3.platformOffers.errors.action'));
  }
  remove(item: PlatformOfferListItem) {
    if (!this.can().delete) return;
    const ref = this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.platformOffers.confirm.deleteTitle',
        message: 'd3.platformOffers.confirm.deleteMessage',
        confirmLabel: 'd3.platformOffers.confirm.deleteAction',
        icon: 'trash',
        tone: 'danger',
      },
    });
    ref.afterClosed().subscribe((confirmed) => {
      if (confirmed) this.deleteOffer(item);
    });
  }
  private deleteOffer(item: PlatformOfferListItem) {
    this.busyId.set(item.id);
    this.service.delete(item.id).subscribe({
      next: () => {
        this.busyId.set(null);
        this.load();
        this.loadCounts();
        this.toastr.success(
          this.translate.instant('d3.platformOffers.deleted'),
        );
      },
      error: (e) => this.onActionError(e),
    });
  }
  lang() {
    return this.router.url.split('/')[1] || 'ar';
  }
  createLink() {
    return ['/', this.lang(), 'd3', 'platform-offers', 'create'];
  }
  editLink(id: number) {
    return ['/', this.lang(), 'd3', 'platform-offers', id, 'edit'];
  }
  private offerTree(id: number) {
    return this.router.createUrlTree(['/', this.lang(), 'd3', 'platform-offers', id]);
  }
  /** The row's real address, for its link (BUG-4026). */
  offerHref(id: number): string {
    return this.rowLinks.href(this.offerTree(id));
  }
  open(id: number, event?: Event) {
    this.rowLinks.open(this.offerTree(id), event);
  }

  /**
   * Enter on the row itself opens the offer. Enter on a button inside it (⋮, copy code) bubbles
   * up here too — that button handles its own action, so ignore it (BUG-4229: it navigated to the
   * offer instead of opening the menu / copying the code).
   */
  onRowEnter(id: number, event: Event) {
    if (event.target !== event.currentTarget) return;
    this.open(id);
  }
}
