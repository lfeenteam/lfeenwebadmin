import { ChangeDetectorRef, Component, DestroyRef, computed, inject, OnInit } from '@angular/core';
import { isForbiddenError, isServerResponseError } from '../../utils/transport-error.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { readDayRangeParams } from '../../utils/date-param.util';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MaterialModule } from 'src/app/material.module';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { Subject, catchError, debounceTime, distinctUntilChanged, from, map, mergeMap, of, switchMap, tap, toArray } from 'rxjs';
import { BookingService } from './services/booking.service';
import { Booking, BookingApiStatus, BookingListResponse, BookingOrigin, BookingStats, BOOKINGS_PAGE_SIZE, BOOKING_ORIGIN_OPTIONS, BOOKING_STATUS_OPTIONS } from './interfaces/booking.model';
import { SingleDateCalendarComponent } from './components/single-date-calendar/single-date-calendar.component';
import { BookingDetailDrawerComponent } from './components/booking-detail-drawer/booking-detail-drawer.component';
import { ChangeUnitDialogComponent } from './components/change-unit-dialog/change-unit-dialog.component';
import { CancelBookingDialogComponent } from './components/cancel-booking-dialog/cancel-booking-dialog.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { getVisiblePages, formatLocalizedNumber, readPageParam } from 'src/app/utils/pagination.util';
import { LoginService } from '../../services/login/login.service';
import { ReviewReportsComponent, ReviewReportsCount } from './components/review-reports/review-reports.component';
import { BlockedWordsComponent } from './components/blocked-words/blocked-words.component';
import { BOOKING_REVIEW_PERMISSIONS, hasBookingPermission } from './interfaces/review-report.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { riyadhCalendarDaysBetween } from 'src/app/utils/date-format.util';
import { PermissionService } from '../../services/permission.service';
import { BOOKING_CANCEL_PERMISSION } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { riyadhToday } from '../control-center/interfaces/riyadh-time.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';
import { BackToCloseService } from 'src/app/services/back-to-close.service';

/** Page-level view; the reported-reviews queue lives at ?tab=reviews, the blocklist at ?tab=blocked-words. */
type BookingsView = 'bookings' | 'reviews' | 'blocked-words';

interface MetricCard {
  titleKey: string;
  value: string;
  icon: string;
  tone: 'green' | 'gray' | 'black' | 'orange';
  isCurrency?: boolean;
  /** Filter the card applies when clicked (BUG-3223); no filter = a plain, non-clickable figure. */
  filter?: MetricFilter;
  /** Tooltip explaining what the figure counts. */
  hintKey?: string;
}

/** A metric card's filter: a status, optionally limited to bookings arriving today (Riyadh). */
interface MetricFilter {
  status: BookingApiStatus | 'all';
  arrivingToday?: boolean;
}

@Component({
  selector: 'app-all-bookings',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, SingleDateCalendarComponent, BookingDetailDrawerComponent, DashboardLoadingComponent, DashboardEmptyComponent, ReviewReportsComponent, BlockedWordsComponent, AppPluralPipe, RovingFocusDirective],
  // Dialog components are opened imperatively via MatDialog, so they are not
  // listed in `imports`.
  templateUrl: './all-bookings.component.html',
  styleUrl: './all-bookings.component.scss',
})
export class AllBookingsComponent implements OnInit {
  private translate = inject(TranslateService);
  private cdr       = inject(ChangeDetectorRef);
  private bookingService = inject(BookingService);
  private toastr    = inject(ToastrService);
  private dialog    = inject(MatDialog);
  private router    = inject(Router);
  private route     = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private loginService = inject(LoginService);
  private perms = inject(PermissionService);
  private backToClose = inject(BackToCloseService);
  // Left for another page with the drawer open: its step is dropped, never closed on a page that's gone.
  private readonly forgetDetailBackStep = this.destroyRef.onDestroy(() => {
    if (this.detailBackStep) this.backToClose.forget(this.detailBackStep);
  });
  /**
   * BUG-2739 / BUG-4116: each action needs its own permission —
   * change-unit is Bookings.Update, cancel is Bookings.Cancel.
   */
  readonly canChangeUnit = computed(() => this.perms.actions('bookings').update);
  readonly canCancelBooking = computed(() => this.perms.has(BOOKING_CANCEL_PERMISSION));

  // ── Reported reviews tab ──────────────────────────────────────────────────
  readonly canViewReviews = computed(() =>
    hasBookingPermission(this.loginService.permissions(), BOOKING_REVIEW_PERMISSIONS.view));
  readonly canModerateReviews = computed(() =>
    hasBookingPermission(this.loginService.permissions(), BOOKING_REVIEW_PERMISSIONS.moderate));

  activeView: BookingsView = 'bookings';
  /** Tab badge; null until the queue has been fetched once. */
  reviewsCount: ReviewReportsCount | null = null;
  // The bookings list is only fetched while its tab is shown; a reload requested
  // meanwhile (e.g. a language switch) marks it stale for the next switch back.
  private bookingsStale = true;

  private searchSubject = new Subject<string>();
  // Every filter/paging change pushes here; switchMap cancels any in-flight
  // request so a slow earlier response can never overwrite a newer one.
  /** Emits `syncUrl`: whether this load should also mirror the filters into the URL. */
  private reload$ = new Subject<boolean>();

  currentLang = this.translate.currentLang || this.translate.defaultLang || 'ar';
  currentDir: 'rtl' | 'ltr' = this.currentLang === 'en' ? 'ltr' : 'rtl';

  searchQuery   = '';
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  checkInDate   = '';
  checkOutDate  = '';
  selectedStatus: BookingApiStatus | 'all' = 'all';
  selectedOrigin: BookingOrigin | 'all' = 'all';
  currentPage   = 1;
  pageSize      = BOOKINGS_PAGE_SIZE;

  loading  = false;
  /** The last list request failed — the table shows error + retry and the cards show "—", not zeros. */
  loadError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  loadForbidden = false;
  /** The server answered with an error (not a dropped connection) — don't tell the admin to check their connection (BUG-3837). */
  loadServerError = false;
  bookings: Booking[] = [];
  totalCount = 0;
  totalPages = 1;
  private stats: BookingStats | null = null;

  displayedColumns = ['bookingNumber', 'client', 'unit', 'dates', 'amount', 'status', 'action'];

  statusOptions = BOOKING_STATUS_OPTIONS;
  originOptions = BOOKING_ORIGIN_OPTIONS;

  mobileFilterOpen = false;

  toggleMobileFilter(): void {
    this.mobileFilterOpen = !this.mobileFilterOpen;
  }

  closeMobileFilter(): void {
    this.mobileFilterOpen = false;
  }

  // ── Booking detail drawer ─────────────────────────────────────────────────
  detailDrawerOpen = false;
  selectedBookingId: string | null = null;

  /** The drawer's step in the browser history, which Back takes off to close it (BUG-4567); 0 = none. */
  private detailBackStep = 0;

  openBookingDetail(bookingId: string): void {
    this.selectedBookingId = bookingId;
    this.detailDrawerOpen = true;
    this.addDetailBackStep();
  }

  closeBookingDetail(): void {
    this.detailDrawerOpen = false;
    // Opened from ?booking= (the header search, TAS-2999): drop it, so a reload or a filter
    // change doesn't reopen the drawer.
    const dropBookingParam = this.route.snapshot.queryParamMap.has('booking')
      ? () => { this.router.navigate([], { relativeTo: this.route, queryParams: { booking: null }, queryParamsHandling: 'merge', replaceUrl: true }); }
      : undefined;
    const step = this.detailBackStep;
    this.detailBackStep = 0;
    // Closed by ✕ / Esc / the dimmed page: its step comes off first, so the next Back leaves the page as
    // before; the ?booking= drop goes after it, or the step's Back would take the new address off.
    if (step) this.backToClose.closed(step, dropBookingParam);
    else dropBookingParam?.();
  }

  /**
   * BUG-4567: Back (the phone's or the browser's) with the drawer open closes it and stays on the list,
   * with its filters and page, instead of leaving for the page before (as in HOST and the client).
   * Another booking opened while it's open (a header search from here) keeps the one step.
   */
  private addDetailBackStep(): void {
    if (this.detailBackStep || !this.backToClose.isOn()) return;
    this.detailBackStep = this.backToClose.opened(() => {
      // Back already took the step off.
      this.detailBackStep = 0;
      this.closeBookingDetail();
      this.cdr.markForCheck();
    });
  }

  // ── Change unit dialog ────────────────────────────────────────────────────
  openChangeUnit(booking: Booking): void {
    if (!this.canChangeUnit()) return;
    const dialogRef = this.dialog.open(ChangeUnitDialogComponent, {
      width: '512px',
      maxWidth: '95vw',
      panelClass: 'change-unit-dialog-panel',
      data: {
        bookingId: booking.id,
        bookingNumber: booking.bookingNumber,
        currentUnitId: booking.unit.id,
        propertyId: booking.unit.propertyId,
      },
    });

    dialogRef.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((changed: boolean | undefined) => {
        // The dialog performs the change-unit request and its own toast; just
        // refresh the list when it reports success.
        if (changed) this.reload();
      });
  }

  // ── Cancel booking dialog ────────────────────────────────────────────────
  openCancelBooking(booking: Booking): void {
    if (!this.canCancelBooking()) return;
    const dialogRef = this.dialog.open(CancelBookingDialogComponent, {
      width: '512px',
      maxWidth: '95vw',
      panelClass: 'cancel-booking-dialog-panel',
      data: {
        bookingId: booking.id,
        bookingNumber: booking.bookingNumber,
      },
    });

    dialogRef.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((cancelled: boolean | undefined) => {
        // The dialog performs the cancel request and its own toast; just refresh
        // the list when it reports success.
        if (cancelled) this.reload();
      });
  }

  ngOnInit(): void {
    this.readQueryParams();

    // ?booking=<bookingId> opens that booking's details over the list (TAS-2999). Followed,
    // not read once: a search from this same page only changes the query params.
    this.route.queryParamMap
      .pipe(map(p => p.get('booking')?.trim() || null), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(id => {
        if (id) this.openBookingDetail(id);
        this.cdr.markForCheck();
      });

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ lang }) => {
        this.currentLang = lang;
        this.currentDir  = lang === 'en' ? 'ltr' : 'rtl';
        // Property/unit/city text comes back localized by the server based on the
        // Accept-Language header, so a lang switch needs a refetch to pick it up.
        // No URL sync here: the filters didn't change, and languageSyncGuard fires
        // this mid-navigation — a router.navigate([]) now would cancel the
        // navigation that switched the language and bounce the user back here.
        this.reload(false);
      });

    this.searchSubject
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(term => {
        this.searchQuery = term;
        this.currentPage = 1;
        this.reload();
      });

    this.reload$
      .pipe(
        tap(syncUrl => {
          this.loading = true;
          if (syncUrl) this.syncQueryParams();
          this.cdr.markForCheck();
        }),
        switchMap(() => this.bookingService.getBookings({
          pageNumber: this.currentPage,
          pageSize: this.pageSize,
          search: this.searchQuery.trim() || undefined,
          status: this.selectedStatus !== 'all' ? this.selectedStatus : undefined,
          origin: this.selectedOrigin !== 'all' ? this.selectedOrigin : undefined,
          checkInDate: this.checkInDate || undefined,
          checkOutDate: this.checkOutDate || undefined,
        }).pipe(
          // A failed load shows an inline error + retry (handled below), not a toast.
          catchError((err) => {
            this.loadForbidden = isForbiddenError(err);
            this.loadServerError = !this.loadForbidden && isServerResponseError(err);
            return of(null);
          })
        )),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((res: BookingListResponse | null) => {
        // A restored ?page= (or bookings removed since) can point past the last page — step back,
        // to page 1 when the filters match nothing at all (BUG-3837).
        if (res && res.data.length === 0 && this.currentPage > Math.max(1, res.totalPages)) {
          this.currentPage = Math.max(1, res.totalPages);
          this.reload();
          return;
        }
        this.loadError = !res;
        if (res) {
          this.loadForbidden = false;
          this.loadServerError = false;
        }
        if (res) {
          this.bookings = res.data.map(item => this.bookingService.mapApiItemToBooking(item, this.currentLang));
          this.totalCount = res.totalCount;
          this.totalPages = Math.max(1, res.totalPages);
          this.stats = res.stats;
        } else {
          this.bookings = [];
          this.totalCount = 0;
          this.totalPages = 1;
          this.stats = null;
        }
        this.loading = false;
        this.cdr.markForCheck();
      });

    this.initCalendar();
    this.reload();

    // Off the reviews tab the queue component isn't mounted, so fetch once for the badge.
    if (this.activeView !== 'reviews') this.loadReviewsCount();
  }

  private reload(syncUrl = true): void {
    if (this.activeView !== 'bookings') {
      this.bookingsStale = true;
      return;
    }
    this.bookingsStale = false;
    this.reload$.next(syncUrl);
    // Same filters drive the calendar; it refetches only when they (or the month/mode) change.
    this.loadCalendar();
  }

  // ── Page tabs ─────────────────────────────────────────────────────────────
  setView(view: BookingsView): void {
    if (view === this.activeView) return;
    if (view !== 'bookings' && !this.canViewReviews()) return;
    this.activeView = view;
    this.closeMobileFilter();
    // reload() syncs the query params itself — one navigation either way, so two
    // back-to-back 'merge' navigations can't race each other over `tab`.
    if (view === 'bookings' && this.bookingsStale) this.reload();
    else this.syncQueryParams();
  }

  onReviewsCountChange(count: ReviewReportsCount): void {
    this.reviewsCount = count;
    this.cdr.markForCheck();
  }

  private loadReviewsCount(): void {
    if (!this.canViewReviews()) return;
    this.bookingService.getReviewReports()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: items => this.onReviewsCountChange({
          total: items.length,
          highPriority: items.filter(i => i.isHighPriority).length,
        }),
        error: () => { /* badge simply stays hidden */ },
      });
  }

  reviewsBadge(): string {
    return formatLocalizedNumber(this.reviewsCount?.total ?? 0, this.currentLang);
  }

  // ── Query-param sync ─────────────────────────────────────────────────────
  private readQueryParams(): void {
    const qp = this.route.snapshot.queryParamMap;

    const tab = qp.get('tab');
    if ((tab === 'reviews' || tab === 'blocked-words') && this.canViewReviews()) this.activeView = tab;

    // A shared / hand-edited link can carry a longer ?q= than the box allows (BUG-3634).
    this.searchQuery = clampSearch(qp.get('q'));
    // An invalid day is dropped (and leaves the URL on the first reload) and a reversed
    // range is swapped, else the API answers 400 and Retry can't get past it (BUG-5272).
    const dates = readDayRangeParams(qp.get('checkIn'), qp.get('checkOut'));
    this.checkInDate = dates.from;
    this.checkOutDate = dates.to;

    const status = qp.get('status');
    if (status && this.statusOptions.some(o => o.value === status)) {
      this.selectedStatus = status as BookingApiStatus;
    }

    const origin = qp.get('origin');
    if (origin && this.originOptions.some(o => o.value === origin)) {
      this.selectedOrigin = origin as BookingOrigin;
    }

    // Capped at the API limit, else ?page=999999 is a 400 that Retry can't get past (BUG-3837).
    this.currentPage = readPageParam(qp.get('page'));
  }

  private syncQueryParams(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        tab: this.activeView !== 'bookings' ? this.activeView : null,
        q: this.searchQuery.trim() || null,
        status: this.selectedStatus !== 'all' ? this.selectedStatus : null,
        origin: this.selectedOrigin !== 'all' ? this.selectedOrigin : null,
        checkIn: this.checkInDate || null,
        checkOut: this.checkOutDate || null,
        page: this.currentPage > 1 ? this.currentPage : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconEn(): boolean {
    return this.currentLang === 'en';
  }

  get metrics(): MetricCard[] {
    // "—" instead of 0 until stats arrive, and on a failed load, so the cards never read as
    // real figures (BUG-3449, BUG-3959). A reload keeps the previous stats until the new ones land.
    const ready = !this.loadError && !!this.stats;
    const fmt = (v: number | undefined) => ready ? this.formatMetricNumber(v ?? 0) : '—';
    return [
      { titleKey: 'd3.bookings.cards.totalBookings',  value: fmt(this.stats?.totalCount),   icon: 'calendar',     tone: 'black',
        filter: { status: 'all' } },
      { titleKey: 'd3.bookings.cards.confirmed',       value: fmt(this.stats?.confirmedCount), icon: 'circle-check', tone: 'green',
        filter: { status: 'Confirmed' } },
      { titleKey: 'd3.bookings.cards.awaitingArrival', value: fmt(this.stats?.awaitingArrivalCount), icon: 'clock-hour-3', tone: 'orange',
        filter: { status: 'AwaitingCheckIn', arrivingToday: true }, hintKey: 'd3.bookings.cards.awaitingArrivalHint' },
      { titleKey: 'd3.bookings.cards.todayRevenue',    value: fmt(this.stats?.todayRevenue), icon: 'coin', tone: 'black', isCurrency: ready },
    ];
  }

  /**
   * Whether the table currently shows exactly a card's slice: its status, and its dates
   * (today as check-in for "awaiting arrival", no date filter for the others).
   */
  isMetricActive(card: MetricCard): boolean {
    const f = card.filter;
    if (!f || this.selectedStatus !== f.status || this.checkOutDate) return false;
    return f.arrivingToday ? this.checkInDate === riyadhToday() : !this.checkInDate;
  }

  /** Card click: apply its filter (search and origin stay); clicking the active card again resets to all. */
  applyMetric(card: MetricCard): void {
    const f = card.filter;
    if (!f) return;
    const reset = this.isMetricActive(card) && f.status !== 'all';
    this.selectedStatus = reset ? 'all' : f.status;
    this.checkInDate = !reset && f.arrivingToday ? riyadhToday() : '';
    this.checkOutDate = '';
    this.currentPage = 1;
    if (this.checkInDate) {
      // Keep the calendar on the filtered day, as picking the date by hand does.
      const [y, m, d] = this.checkInDate.split('-').map(Number);
      this.calSelected = new Date(y, m - 1, d);
      this.calMonth = new Date(y, m - 1, 1);
    }
    this.reload();
  }

  retryLoad(): void {
    this.reload();
  }

  private formatMetricNumber(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  trackByBookingId(_index: number, booking: Booking): string {
    return booking.id;
  }

  get pagedBookings(): Booking[] {
    return this.bookings;
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages, 2);
  }

  get paginationSummary(): string {
    const start = this.totalCount === 0 ? 0 : Math.min((this.currentPage - 1) * this.pageSize + 1, this.totalCount);
    const end   = Math.min(this.currentPage * this.pageSize, this.totalCount);
    const locale = appLocale(this.currentLang);
    return this.currentDir === 'rtl'
      ? `عرض ${start.toLocaleString(locale)} - ${end.toLocaleString(locale)} من أصل ${this.totalCount.toLocaleString(locale)} حجز`
      : `Showing ${start.toLocaleString(locale)} - ${end.toLocaleString(locale)} of ${this.totalCount.toLocaleString(locale)} bookings`;
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
    this.reload();
  }

  onSearch(q: string): void {
    this.searchSubject.next(clampSearch(q));
  }

  onStatusChange(status: BookingApiStatus | 'all'): void {
    this.selectedStatus = status;
    this.currentPage = 1;
    this.reload();
  }

  onOriginChange(origin: BookingOrigin | 'all'): void {
    this.selectedOrigin = origin;
    this.currentPage = 1;
    this.reload();
  }

  get hasActiveFilters(): boolean {
    return !!this.searchQuery.trim() || !!this.checkInDate || !!this.checkOutDate
      || this.selectedStatus !== 'all';
  }

  clearFilters(): void {
    if (!this.hasActiveFilters) return;
    this.searchQuery = '';
    this.checkInDate = '';
    this.checkOutDate = '';
    this.selectedStatus = 'all';
    this.currentPage = 1;
    this.reload();
  }

  onCheckInSelect(date: string): void {
    this.checkInDate = date;
    // Keep the range coherent: a check-out that now sits before check-in is dropped.
    if (this.checkOutDate && this.checkOutDate < date) {
      this.checkOutDate = '';
      this.toastr.info(this.translate.instant('d3.bookings.filters.checkOutClearedHint'));
    }
    this.currentPage = 1;
    // In the calendar, jump to the picked day so the range is on screen.
    const [y, m, d] = date.split('-').map(Number);
    if (y && m && d) {
      this.calSelected = new Date(y, m - 1, d);
      this.calMonth = new Date(y, m - 1, 1);
    }
    this.reload();
  }

  onCheckOutSelect(date: string): void {
    if (this.checkInDate && date < this.checkInDate) {
      this.toastr.error(this.translate.instant('d3.bookings.filters.dateRangeError'));
      return;
    }
    this.checkOutDate = date;
    this.currentPage = 1;
    this.reload();
  }

  // ── Calendar view ─────────────────────────────────────────────────────────
  // Built on the same list endpoint and filters as the table: one request per day of the
  // shown month (checkInDate or checkOutDate = that day), then only the bookings whose
  // date is exactly that day are kept, so it is correct whether the API filter means
  // "on this day" or "from this day". Requests run four at a time; a month is cached
  // until a filter changes.

  viewMode: 'table' | 'calendar' = 'table';
  calMode: 'in' | 'out' = 'in';
  calMonth = this.startOfMonth(new Date());
  calSelected: Date = this.startOfDay(new Date());
  calLoading = false;
  calError = false;
  /** 'YYYY-MM-DD' → bookings arriving (or leaving) that day. */
  private calDays = new Map<string, Booking[]>();
  /** Days whose request hit the page cap (more bookings than were fetched). */
  private calCapped = new Set<string>();
  /** Capped days → the API's totalCount, so counts show the real number, not just the fetched page. */
  private calTotals = new Map<string, number>();
  private calCacheKey = '';
  private calLoad$ = new Subject<void>();
  private readonly calPageSize = 50;

  readonly calStatusColor: Record<string, string> = {
    confirmed: 'var(--d3-green-500)', checked_in: 'var(--d3-blue-500)', awaiting_checkin: 'var(--d3-amber-500)', awaiting_checkout: 'var(--d3-amber-500)',
    awaiting_previous_checkout: 'var(--d3-amber-500)', awaiting_payment: 'var(--d3-amber-500)',
    completed: 'var(--d3-ink-500)', cancelled: 'var(--d3-red-500)', no_show: 'var(--d3-red-500)', blocked: 'var(--d3-red-500)',
    on_hold: 'var(--d3-purple-500)', awaiting_ack: 'var(--d3-purple-500)', pending: 'var(--d3-yellow-500)', unconfirmed: 'var(--d3-yellow-500)',
    expired: 'var(--d3-ink-500)', unknown: 'var(--d3-ink-500)',
  };

  setViewMode(mode: 'table' | 'calendar'): void {
    if (mode === this.viewMode) return;
    this.viewMode = mode;
    if (mode === 'calendar') this.loadCalendar();
  }

  setCalMode(mode: 'in' | 'out'): void {
    if (mode === this.calMode) return;
    this.calMode = mode;
    this.loadCalendar();
  }

  shiftMonth(step: number): void {
    this.calMonth = new Date(this.calMonth.getFullYear(), this.calMonth.getMonth() + step, 1);
    const sameMonth = this.calSelected.getFullYear() === this.calMonth.getFullYear()
      && this.calSelected.getMonth() === this.calMonth.getMonth();
    if (!sameMonth) this.calSelected = new Date(this.calMonth);
    this.loadCalendar();
  }

  goToToday(): void {
    const today = this.startOfDay(new Date());
    this.calSelected = today;
    if (this.calMonth.getTime() !== this.startOfMonth(today).getTime()) {
      this.calMonth = this.startOfMonth(today);
      this.loadCalendar();
    }
  }

  selectDay(day: Date): void {
    this.calSelected = day;
  }

  /** Grid cells for the month: leading blanks so the 1st lands on its weekday (week starts Sunday). */
  get calCells(): (Date | null)[] {
    const y = this.calMonth.getFullYear(), m = this.calMonth.getMonth();
    const days = new Date(y, m + 1, 0).getDate();
    const cells: (Date | null)[] = Array(new Date(y, m, 1).getDay()).fill(null);
    for (let d = 1; d <= days; d++) cells.push(new Date(y, m, d));
    return cells;
  }

  /** Weekday headers, Sunday first (Arabic uses the usual one-letter initials). */
  get calWeekdays(): string[] {
    if (this.currentLang === 'ar') return ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
    const fmt = new Intl.DateTimeFormat(appLocale(this.currentLang), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, 1 + i))); // 2023-01-01 was a Sunday
  }

  get calMonthTitle(): string {
    return this.calMonth.toLocaleDateString(appLocale(this.currentLang), { month: 'long', year: 'numeric' });
  }

  get calSelectedTitle(): string {
    return this.calSelected.toLocaleDateString(appLocale(this.currentLang), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  get calSelectedMonthShort(): string {
    return this.calSelected.toLocaleDateString(appLocale(this.currentLang), { month: 'long' });
  }

  dayBookings(day: Date | null): Booking[] {
    return day ? this.calDays.get(this.dayKey(day)) ?? [] : [];
  }

  isCapped(day: Date): boolean {
    return this.calCapped.has(this.dayKey(day));
  }

  /** Real booking count for the day: the API's totalCount when the page was capped, else what was loaded. */
  dayTotal(day: Date | null): number {
    if (!day) return 0;
    const key = this.dayKey(day);
    return this.calTotals.get(key) ?? this.calDays.get(key)?.length ?? 0;
  }

  get selectedDayBookings(): Booking[] {
    const time = (b: Booking) => (this.calMode === 'in' ? b.checkIn : b.checkOut)?.getTime() ?? 0;
    return [...this.dayBookings(this.calSelected)].sort((a, b) => time(a) - time(b));
  }

  get calMonthTotal(): number {
    let n = 0;
    this.calDays.forEach((list, key) => n += this.calTotals.get(key) ?? list.length);
    return n;
  }

  /** Statuses present this month with their counts and the API's own labels. */
  get calLegend(): { status: string; label: string; count: number }[] {
    const map = new Map<string, { status: string; label: string; count: number }>();
    this.calDays.forEach(list => list.forEach(b => {
      const entry = map.get(b.status) ?? { status: b.status, label: b.statusLabel, count: 0 };
      entry.count++;
      map.set(b.status, entry);
    }));
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  isToday(day: Date): boolean {
    return day.getTime() === this.startOfDay(new Date()).getTime();
  }

  isPast(day: Date): boolean {
    return day.getTime() < this.startOfDay(new Date()).getTime();
  }

  /** Inside the table's date filter (from check-in date to check-out date); no filter = every day. */
  inDateRange(day: Date): boolean {
    const key = this.dayKey(day);
    return (!this.checkInDate || key >= this.checkInDate) && (!this.checkOutDate || key <= this.checkOutDate);
  }

  isSelected(day: Date): boolean {
    return day.getTime() === this.calSelected.getTime();
  }

  bookingTime(b: Booking): string {
    const d = this.calMode === 'in' ? b.checkIn : b.checkOut;
    return d ? d.toLocaleTimeString(appLocale(this.currentLang), { hour: 'numeric', minute: '2-digit' }) : '';
  }

  /** Called from reload() and the mode/month controls; cached per month + mode + filters. */
  private loadCalendar(force = false): void {
    if (this.viewMode !== 'calendar' || this.activeView !== 'bookings') return;
    const key = [this.dayKey(this.calMonth), this.calMode, this.searchQuery.trim(), this.selectedStatus, this.selectedOrigin, this.checkInDate, this.checkOutDate, this.currentLang].join('|');
    if (!force && key === this.calCacheKey && !this.calError) return;
    this.calCacheKey = key;
    this.calLoad$.next();
  }

  retryCalendar(): void {
    this.loadCalendar(true);
  }

  private initCalendar(): void {
    this.calLoad$
      .pipe(
        tap(() => {
          this.calLoading = true;
          this.calError = false;
          this.calDays = new Map();
          this.calCapped = new Set();
          this.calTotals = new Map();
          this.cdr.markForCheck();
        }),
        switchMap(() => {
          // Only the days inside the date filter are fetched (and shown with bookings).
          const days = this.calCells.filter((d): d is Date => !!d && this.inDateRange(d));
          return from(days).pipe(
            mergeMap(day => this.bookingService.getBookings({
              pageNumber: 1,
              pageSize: this.calPageSize,
              search: this.searchQuery.trim() || undefined,
              status: this.selectedStatus !== 'all' ? this.selectedStatus : undefined,
              origin: this.selectedOrigin !== 'all' ? this.selectedOrigin : undefined,
              ...(this.calMode === 'in' ? { checkInDate: this.dayKey(day) } : { checkOutDate: this.dayKey(day) }),
            }).pipe(map(res => ({ day, res }))), 4),
            toArray(),
            catchError(() => of(null)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(results => {
        this.calLoading = false;
        if (!results) {
          this.calError = true;
          this.calCacheKey = '';
          this.cdr.markForCheck();
          return;
        }
        for (const { day, res } of results) {
          const key = this.dayKey(day);
          const list = res.data
            .map(item => this.bookingService.mapApiItemToBooking(item, this.currentLang))
            .filter(b => {
              const d = this.calMode === 'in' ? b.checkIn : b.checkOut;
              return !!d && this.dayKey(d) === key;
            });
          if (list.length) this.calDays.set(key, list);
          // Every fetched item matched the day, so the server's totalCount is trustworthy for it.
          if (res.totalCount > res.data.length && list.length >= res.data.length) {
            this.calCapped.add(key);
            this.calTotals.set(key, res.totalCount);
          }
        }
        this.cdr.markForCheck();
      });
  }

  private dayKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  private startOfDay(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  private startOfMonth(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  // ── Redesign helpers ─────────────────────────────────────────────────────

  /** Metric card tone → Tailwind tone class (tw-tone-*) from the project config. */
  metricTone(card: MetricCard): string {
    return { green: 'tw-tone-green', orange: 'tw-tone-amber', gray: 'tw-tone-violet', black: 'tw-tone-navy' }[card.tone];
  }

  /** Statuses shown as chips beside the search; the rest sit in the "more" menu. */
  private readonly chipStatuses: (BookingApiStatus | 'all')[] =
    ['all', 'Confirmed', 'AwaitingCheckIn', 'CheckedIn', 'AwaitingCheckOut', 'Completed', 'Cancelled'];

  get chipStatusOptions() {
    return this.statusOptions.filter(o => this.chipStatuses.includes(o.value));
  }

  get moreStatusOptions() {
    return this.statusOptions.filter(o => !this.chipStatuses.includes(o.value));
  }

  /** The selected status when it lives in the "more" menu (its button then shows it). */
  get selectedMoreStatus() {
    return this.moreStatusOptions.find(o => o.value === this.selectedStatus);
  }

  /** Dot colour per status, matching the status badges. */
  statusDot(status: BookingApiStatus | 'all'): string {
    // Same colours as the .status-badge dots in the table.
    const colors: Partial<Record<BookingApiStatus, string>> = {
      Confirmed: 'var(--d3-green-500)', CheckedIn: 'var(--d3-blue-500)', AwaitingCheckIn: 'var(--d3-amber-500)', AwaitingCheckOut: 'var(--d3-amber-500)',
      AwaitingPreviousGuestCheckOut: 'var(--d3-amber-500)', AwaitingPayment: 'var(--d3-amber-500)',
      Completed: 'var(--d3-ink-500)', Cancelled: 'var(--d3-red-500)', NoShow: 'var(--d3-red-500)', Blocked: 'var(--d3-red-500)',
      OnHold: 'var(--d3-purple-500)', AwaitingCustomerAcknowledgement: 'var(--d3-purple-500)', Pending: 'var(--d3-yellow-500)', Unconfirmed: 'var(--d3-yellow-500)',
      Expired: 'var(--d3-ink-500)', Unknown: 'var(--d3-ink-500)',
    };
    return status === 'all' ? '' : colors[status] ?? 'var(--d3-slate-400)';
  }

  /**
   * Whole nights between check-in and check-out (null when a date is missing), counted in
   * Riyadh calendar days — the same days the check-in/out labels show — so the count never
   * depends on the viewer's browser time zone.
   */
  nightsOf(booking: Booking): number | null {
    if (!booking.checkIn || !booking.checkOut) return null;
    const n = riyadhCalendarDaysBetween(booking.checkIn, booking.checkOut);
    return n > 0 ? n : null;
  }

  selectedStatusLabel(): string {
    const opt = this.statusOptions.find(o => o.value === this.selectedStatus);
    return this.translate.instant(opt?.labelKey ?? 'd3.bookings.status.all');
  }

  displayPage(page: number | '...'): string {
    if (page === '...') return '...';
    return page.toLocaleString(appLocale(this.currentLang));
  }
}
