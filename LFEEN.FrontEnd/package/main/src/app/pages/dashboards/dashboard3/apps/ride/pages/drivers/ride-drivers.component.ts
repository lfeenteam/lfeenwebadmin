import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subject, Subscription, of, timer } from 'rxjs';
import { catchError, distinctUntilChanged, filter as rxFilter, map, switchMap } from 'rxjs/operators';
import {
  RIDE_DRIVERS_PAGE_SIZE, RIDE_DRIVERS_VIEWS, RideDriverFilter, RideDriverListItem, RideDriverPage, RideDriversView,
} from '../../interfaces/ride-drivers.model';
import { RIDE_LIVE_RULES, RideLivePage } from '../../interfaces/ride-live-drivers.model';
import { RideLiveDriversApi } from '../../services/ride-live-drivers.service';
import { RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversQueue } from '../../services/ride-drivers.service';
import { parseRideDriversError } from '../../utils/ride-drivers-errors';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';

interface ListState {
  view: RideDriversView;
  filter: RideDriverFilter;
  q: string;
  /** Kept for old links (?page=); the list always starts at page 1 and grows with "Show more". */
  page: number;
}

const SEARCH_DEBOUNCE_MS = 350;

/** A row's connection right now: from drivers/live; approved captains missing from it are offline. */
export type RideRowLive = 'online' | 'trip' | 'busy' | 'offline';

/** Tabs whose captains can be in different statuses: those rows show their status. */
const MIXED_STATUS: ReadonlySet<RideDriverFilter> = new Set(['all', 'renewal_pending']);

/**
 * TAS-3518: Lfeen Ride captains (designs A-004 / A-009; chosen layout "row cards"). One sidebar
 * entry (ride-drivers) shown as two items: approval requests and captains (route data). Compact
 * status tabs next to the search; each captain is a card (initial, name, plate · time, action);
 * "Show more" adds the next page. RideDrivers.View opens the page (the relay answers 403
 * otherwise). A card opens the review page ({view}/:driverId).
 */
@Component({
  selector: 'app-ride-drivers',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-drivers.component.html',
  styleUrl: './ride-drivers.component.scss',
})
export class RideDriversComponent implements OnInit {
  private api = inject(RideDriversApi);
  private queue = inject(RideDriversQueue);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  readonly translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_DRIVERS_LOCAL_DATA;
  /** Which sidebar item opened the page (route data): approval requests or captains. */
  readonly view: RideDriversView = this.route.snapshot?.data?.['driversView'] === 'captains' ? 'captains' : 'approvals';

  readonly status = signal<PageStatus>('loading');
  readonly listLoading = signal(true);
  readonly moreLoading = signal(false);
  readonly listError = signal<string | null>(null);
  readonly rows = signal<RideDriverListItem[]>([]);
  readonly total = signal<number | null>(null);
  /** Each tab's count, as the relay sends it with the list (`counts`); empty until it does. */
  readonly counts = this.queue.counts;
  readonly state = signal<ListState>({ view: this.view, filter: RIDE_DRIVERS_VIEWS[this.view][0], q: '', page: 1 });
  /** What the search box shows while typing (the URL catches up after the debounce). */
  readonly searchText = signal('');

  readonly filters = computed(() => RIDE_DRIVERS_VIEWS[this.state().view]);
  readonly pageSize = RIDE_DRIVERS_PAGE_SIZE;
  readonly showStatus = computed(() => MIXED_STATUS.has(this.state().filter));
  /** More to load: fewer rows than the total, or (no total) the last page came back full. */
  readonly hasMore = computed(() => {
    const t = this.total();
    return t === null ? this.lastPageFull() : this.rows().length < t;
  });

  /**
   * TAS-3849 (captains view only): the working captains from drivers/live, refreshed every 15 s
   * while the tab is visible. null until it answers, or when it can't (no permission, Ride off):
   * the page then shows no live parts at all rather than wrong ones.
   */
  readonly isCaptains = this.view === 'captains';
  /** The live map's API (TAS-3542), provided on the captains routes; absent = no live parts. */
  private liveApi = inject(RideLiveDriversApi, { optional: true });
  readonly live = signal<RideLivePage | null>(null);
  private readonly liveById = computed(() => new Map((this.live()?.items ?? []).map((i) => [i.driverId, i])));
  /** Zone code → name, from the live summary (it lists every active zone). */
  private readonly zoneNames = computed(() => {
    const ar = this.translate.currentLang !== 'en';
    return new Map((this.live()?.summary.zones ?? []).map((z) => [z.code, (ar ? z.nameAr ?? z.nameEn : z.nameEn ?? z.nameAr) ?? z.code]));
  });
  private liveStarted = false;

  private readonly lastPageFull = signal(false);
  private loadedPage = 1;
  private moreSub: Subscription | null = null;
  private readonly listQuery$ = new Subject<ListState>();
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private serviceReady = false;

  constructor() {
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));
  }

  ngOnInit(): void {
    this.listQuery$
      .pipe(
        switchMap((s) => {
          this.moreSub?.unsubscribe();
          this.moreLoading.set(false);
          this.listLoading.set(true);
          this.listError.set(null);
          return this.api.list({ status: s.filter, search: s.q, pageNumber: 1, pageSize: this.pageSize }).pipe(
            map((page) => ({ s, page, error: null as unknown })),
            catchError((error) => of({ s, page: null, error }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ s, page, error }) => {
        this.listLoading.set(false);
        if (!page) {
          this.showError(error, true);
          return;
        }
        this.loadedPage = 1;
        this.rows.set(page.items);
        this.applyPage(s, page);
      });

    this.route.queryParamMap
      .pipe(
        map((p) => readState(p, this.view)),
        distinctUntilChanged((a, b) => a.view === b.view && a.filter === b.filter && a.q === b.q),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((s) => {
        this.state.set({ ...s, page: 1 });
        this.searchText.set(s.q);
        if (this.serviceReady) this.listQuery$.next(this.state());
      });

    this.checkService();
  }

  /**
   * Checks the relay once per session, then loads the list. A relay switched off later answers
   * the list with RIDE_ADMIN_NOT_CONFIGURED, which shows the same "unavailable" state.
   */
  checkService(force = false): void {
    if (this.queue.serviceOk && !force) {
      this.serviceReady = true;
      this.status.set('ready');
      this.listQuery$.next(this.state());
      this.startLive();
      return;
    }
    this.status.set('loading');
    this.api
      .status()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (s) => {
          if (!s.enabled) {
            this.status.set('unavailable');
            return;
          }
          this.queue.serviceOk = true;
          this.serviceReady = true;
          this.status.set('ready');
          this.listQuery$.next(this.state());
          this.startLive();
        },
        error: (err) => {
          const e = parseRideDriversError(err);
          this.status.set(e.target === 'unavailable' ? 'unavailable' : e.target === 'forbidden' ? 'forbidden' : 'error');
        },
      });
  }

  /**
   * Captains view: drivers/live now and every 15 s (skipped while the browser tab is hidden). A
   * failed refresh keeps the last answer; a first failure leaves the live parts hidden.
   */
  private startLive(): void {
    const api = this.liveApi;
    if (!this.isCaptains || !api || this.liveStarted) return;
    this.liveStarted = true;
    const query = { status: 'all' as const, zone: null, search: '', pageNumber: 1, pageSize: RIDE_LIVE_RULES.pageSize };
    timer(0, RIDE_LIVE_RULES.refreshMs)
      .pipe(
        rxFilter(() => typeof document === 'undefined' || !document.hidden),
        switchMap(() => api.live(query).pipe(catchError(() => of(null)))),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((snap) => {
        if (snap) this.live.set(snap);
      });
  }

  /** The row's connection now, or null when it doesn't apply (not approved, or no live data). */
  liveOf(r: RideDriverListItem): RideRowLive | null {
    if (!this.live() || r.statusKey !== 'approved') return null;
    const d = this.liveById().get(r.driverId);
    if (!d) return 'offline';
    // "On a trip" only with a trip id; busy without one is just busy.
    return d.availability === 'busy' ? (d.currentTripId ? 'trip' : 'busy') : 'online';
  }

  /** Busy captains that have a trip in progress (currentTripId), among those the page got. */
  readonly onTrip = computed(() => (this.live()?.items ?? []).filter((i) => i.availability === 'busy' && !!i.currentTripId).length);

  zoneName(code: string | null): string | null {
    return code ? this.zoneNames().get(code) ?? code : null;
  }

  /** Documents completion colour: complete, partly done, or far from done. */
  docsTone(pct: number): string {
    return pct >= 100 ? 'is-ok' : pct >= 50 ? 'is-warn' : 'is-bad';
  }

  retryList(): void {
    this.listQuery$.next(this.state());
  }

  /** "Show more": the next page, added under the cards already shown. */
  loadMore(): void {
    if (this.moreLoading() || this.listLoading() || !this.hasMore()) return;
    const s = this.state();
    const next = this.loadedPage + 1;
    this.moreLoading.set(true);
    this.moreSub = this.api
      .list({ status: s.filter, search: s.q, pageNumber: next, pageSize: this.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.moreLoading.set(false);
          this.loadedPage = next;
          const seen = new Set(this.rows().map((r) => r.driverId));
          this.rows.update((list) => [...list, ...page.items.filter((r) => !seen.has(r.driverId))]);
          this.applyPage(s, page);
        },
        error: (err) => {
          this.moreLoading.set(false);
          this.showError(err, false);
        },
      });
  }

  setFilter(filter: RideDriverFilter): void {
    if (filter === this.state().filter) return;
    this.navigate({ ...this.state(), filter });
  }

  /** Arrow keys move between the tabs (WAI-ARIA tabs pattern). */
  onFilterKey(event: KeyboardEvent): void {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const list = this.filters();
    const i = list.indexOf(this.state().filter);
    const rtl = (this.host.nativeElement.closest('[dir]')?.getAttribute('dir') ?? document.dir) !== 'ltr';
    const forward = event.key === 'ArrowLeft' ? rtl : !rtl;
    const next =
      event.key === 'Home' ? list[0]
      : event.key === 'End' ? list[list.length - 1]
      : list[(i + (forward ? 1 : -1) + list.length) % list.length];
    this.setFilter(next);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-filter="${next}"]`)?.focus());
  }

  onSearch(value: string): void {
    this.searchText.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      const q = value.trim();
      if (q !== this.state().q) this.navigate({ ...this.state(), q });
    }, SEARCH_DEBOUNCE_MS);
  }

  clearSearch(): void {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    if (this.state().q) this.navigate({ ...this.state(), q: '' });
  }

  open(row: RideDriverListItem): void {
    this.router.navigate([row.driverId], { relativeTo: this.route });
  }

  /** The name in the page's language (nameAr / nameEn), falling back to any name. */
  displayName(r: RideDriverListItem): string {
    return (this.translate.currentLang === 'en' ? r.nameEn ?? r.nameAr : r.nameAr ?? r.nameEn) ?? r.name;
  }

  /** A tab's count, or null while it isn't known yet (the tab then shows no number). */
  count(filter: RideDriverFilter): string | null {
    const n = this.counts()[filter];
    return n === null || n === undefined ? null : n.toLocaleString('en-US');
  }

  statusTone(statusKey: string): string {
    switch (statusKey) {
      case 'approved': return 'is-ok';
      case 'rejected': case 'suspended': return 'is-bad';
      case 'pending_review': return 'is-info';
      default: return '';
    }
  }

  statusLabel(statusKey: string): string {
    const key = `d3.ride.drivers.status.${statusKey}`;
    const text = this.translate.instant(key);
    return text === key ? statusKey : text;
  }

  /** Relative time ("3 hours ago"), with the full date in the title. */
  ago(utc: string | null): string {
    if (!utc) return '';
    const t = new Date(utc).getTime();
    if (Number.isNaN(t)) return '';
    const minutes = Math.max(0, Math.round((Date.now() - t) / 60000));
    // Plural forms by count (قبل ساعة، قبل ساعتين، قبل 3 ساعات / 1 hour ago, 2 hours ago).
    if (minutes < 60) return translatePlural(this.translate, 'd3.ride.drivers.time.minutes', Math.max(1, minutes));
    const hours = Math.round(minutes / 60);
    if (hours < 48) return translatePlural(this.translate, 'd3.ride.drivers.time.hours', hours);
    return translatePlural(this.translate, 'd3.ride.drivers.time.days', Math.round(hours / 24));
  }

  fullDate(utc: string | null): string {
    if (!utc) return '';
    const d = new Date(utc);
    if (Number.isNaN(d.getTime())) return '';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  /** Total, tab counts and the review queue from a list answer. */
  private applyPage(s: ListState, page: RideDriverPage): void {
    this.total.set(page.totalCount);
    this.lastPageFull.set(page.items.length === this.pageSize);
    // Tab numbers come from the relay only (every status's count, sent with the list — asked of
    // the backend). Until it sends them the tabs show no numbers, all alike: no counting from
    // the frontend (extra requests, numbers taken at different moments).
    if (page.counts) this.counts.set({ ...page.counts });
    this.queue.set(this.rows().map((r) => r.driverId), s.filter, this.urlParams(s));
  }

  private showError(error: unknown, clear: boolean): void {
    const e = parseRideDriversError(error);
    if (e.target === 'unavailable' || e.target === 'forbidden') {
      if (e.target === 'unavailable') this.queue.serviceOk = false;
      this.status.set(e.target);
      return;
    }
    this.listError.set(e.serverMessage ?? this.translate.instant(e.messageKey));
    if (clear) this.rows.set([]);
  }

  private navigate(s: ListState): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: this.urlParams(s), replaceUrl: true });
  }

  private urlParams(s: ListState): Params {
    const first = RIDE_DRIVERS_VIEWS[s.view][0];
    return {
      status: s.filter === first ? null : s.filter,
      q: s.q || null,
      page: null,
    };
  }
}

/** URL → list state for the page's view; an unknown status falls back to the view's first filter. */
export function readState(p: ParamMap, view: RideDriversView): ListState {
  const filters = RIDE_DRIVERS_VIEWS[view];
  const raw = p.get('status') as RideDriverFilter | null;
  const filter = raw && filters.includes(raw) ? raw : filters[0];
  const page = Math.max(1, parseInt(p.get('page') ?? '1', 10) || 1);
  return { view, filter, q: (p.get('q') ?? '').trim(), page };
}
