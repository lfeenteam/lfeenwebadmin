import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subject, forkJoin, of } from 'rxjs';
import { catchError, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import {
  RIDE_DRIVERS_PAGE_SIZE, RIDE_DRIVERS_VIEWS, RideDriverFilter, RideDriverListItem, RideDriversView,
} from '../../interfaces/ride-drivers.model';
import { RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversQueue } from '../../services/ride-drivers.service';
import { parseRideDriversError } from '../../utils/ride-drivers-errors';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';

interface ListState {
  view: RideDriversView;
  filter: RideDriverFilter;
  q: string;
  page: number;
}

const SEARCH_DEBOUNCE_MS = 350;

const FILTER_ICONS: Record<RideDriverFilter, string> = {
  pending_review: 'hourglass',
  rejected: 'arrow-back-up',
  renewal_pending: 'refresh',
  onboarding: 'pencil',
  approved: 'circle-check',
  suspended: 'lock',
  closed: 'user-off',
  all: 'users',
};

/**
 * TAS-3518: Lfeen Ride captains (designs A-004 / A-009). One sidebar entry (ride-drivers) with
 * two views kept in the URL: approval requests (default) and captains. The status cards are the
 * filters; search is by name or plate; paging is the server's. RideDrivers.View opens the page
 * (the relay answers 403 otherwise). A row opens the review page (captains/:driverId).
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
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_DRIVERS_LOCAL_DATA;
  readonly icons = FILTER_ICONS;
  /** Which sidebar item opened the page (route data): approval requests or captains. */
  readonly view: RideDriversView = this.route.snapshot?.data?.['driversView'] === 'captains' ? 'captains' : 'approvals';

  readonly status = signal<PageStatus>('loading');
  readonly listLoading = signal(true);
  readonly listError = signal<string | null>(null);
  readonly rows = signal<RideDriverListItem[]>([]);
  readonly total = signal<number | null>(null);
  readonly counts = signal<Partial<Record<RideDriverFilter, number | null>>>({});
  readonly countsLoading = signal(true);
  readonly state = signal<ListState>({ view: this.view, filter: RIDE_DRIVERS_VIEWS[this.view][0], q: '', page: 1 });
  /** What the search box shows while typing (the URL catches up after the debounce). */
  readonly searchText = signal('');

  readonly filters = computed(() => RIDE_DRIVERS_VIEWS[this.state().view]);
  readonly pageSize = RIDE_DRIVERS_PAGE_SIZE;
  readonly pageCount = computed(() => {
    const t = this.total();
    return t === null ? null : Math.max(1, Math.ceil(t / this.pageSize));
  });
  readonly canNext = computed(() => {
    const pages = this.pageCount();
    return pages === null ? this.rows().length === this.pageSize : this.state().page < pages;
  });
  readonly rangeText = computed(() => {
    const n = this.rows().length;
    if (!n) return '';
    const start = (this.state().page - 1) * this.pageSize + 1;
    const end = start + n - 1;
    const t = this.total();
    return t === null
      ? this.translate.instant('d3.ride.drivers.list.rangeNoTotal', { start, end })
      : this.translate.instant('d3.ride.drivers.list.range', { start, end, total: t });
  });

  private readonly listQuery$ = new Subject<ListState>();
  private readonly countsQuery$ = new Subject<RideDriversView>();
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private serviceReady = false;
  private lastView: RideDriversView | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));
  }

  ngOnInit(): void {
    this.listQuery$
      .pipe(
        switchMap((s) => {
          this.listLoading.set(true);
          this.listError.set(null);
          return this.api.list({ status: s.filter, search: s.q, pageNumber: s.page, pageSize: this.pageSize }).pipe(
            map((page) => ({ s, page, error: null as unknown })),
            catchError((error) => of({ s, page: null, error }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ s, page, error }) => {
        this.listLoading.set(false);
        if (!page) {
          const e = parseRideDriversError(error);
          if (e.target === 'unavailable' || e.target === 'forbidden') {
            this.status.set(e.target);
            return;
          }
          this.listError.set(e.serverMessage ?? this.translate.instant(e.messageKey));
          this.rows.set([]);
          return;
        }
        this.rows.set(page.items);
        this.total.set(page.totalCount);
        // The count of the open filter is known from this answer.
        if (page.totalCount !== null) this.counts.update((c) => ({ ...c, [s.filter]: page.totalCount }));
        this.queue.set(page.items.map((r) => r.driverId), s.filter, this.urlParams(s));
      });

    this.countsQuery$
      .pipe(
        switchMap((view) => {
          this.countsLoading.set(true);
          const calls = RIDE_DRIVERS_VIEWS[view].map((f) =>
            this.api.list({ status: f, search: '', pageNumber: 1, pageSize: 1 }).pipe(
              map((p) => [f, p.totalCount] as const),
              catchError(() => of([f, null] as const))
            )
          );
          return forkJoin(calls);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((pairs) => {
        this.countsLoading.set(false);
        this.counts.set(Object.fromEntries(pairs));
      });

    this.route.queryParamMap
      .pipe(
        map((p) => readState(p, this.view)),
        distinctUntilChanged((a, b) => a.view === b.view && a.filter === b.filter && a.q === b.q && a.page === b.page),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((s) => {
        this.state.set(s);
        this.searchText.set(s.q);
        if (this.serviceReady) this.fetch(s);
      });

    this.checkService();
  }

  /** Checks the relay once, then loads the list and the counts. */
  checkService(): void {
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
          this.serviceReady = true;
          this.status.set('ready');
          this.lastView = null;
          this.fetch(this.state());
        },
        error: (err) => {
          const e = parseRideDriversError(err);
          this.status.set(e.target === 'unavailable' ? 'unavailable' : e.target === 'forbidden' ? 'forbidden' : 'error');
        },
      });
  }

  retryList(): void {
    this.listQuery$.next(this.state());
  }

  setFilter(filter: RideDriverFilter): void {
    if (filter === this.state().filter) return;
    this.navigate({ ...this.state(), filter, page: 1 });
  }

  /** Arrow keys move between the status cards (WAI-ARIA tabs pattern). */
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
      if (q !== this.state().q) this.navigate({ ...this.state(), q, page: 1 });
    }, SEARCH_DEBOUNCE_MS);
  }

  clearSearch(): void {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    if (this.state().q) this.navigate({ ...this.state(), q: '', page: 1 });
  }

  goPage(page: number): void {
    if (page < 1 || page === this.state().page) return;
    this.navigate({ ...this.state(), page });
  }

  open(row: RideDriverListItem): void {
    this.router.navigate([row.driverId], { relativeTo: this.route });
  }

  count(filter: RideDriverFilter): string {
    const n = this.counts()[filter];
    return n === null || n === undefined ? '—' : n.toLocaleString('en-US');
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
    if (!utc) return '—';
    const t = new Date(utc).getTime();
    if (Number.isNaN(t)) return '—';
    const minutes = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (minutes < 60) return this.translate.instant('d3.ride.drivers.time.minutes', { n: Math.max(1, minutes) });
    const hours = Math.round(minutes / 60);
    if (hours < 48) return this.translate.instant('d3.ride.drivers.time.hours', { n: hours });
    return this.translate.instant('d3.ride.drivers.time.days', { n: Math.round(hours / 24) });
  }

  fullDate(utc: string | null): string {
    if (!utc) return '';
    const d = new Date(utc);
    if (Number.isNaN(d.getTime())) return '';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  private fetch(s: ListState): void {
    this.listQuery$.next(s);
    if (s.view !== this.lastView) {
      this.lastView = s.view;
      this.countsQuery$.next(s.view);
    }
  }

  private navigate(s: ListState): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: this.urlParams(s), replaceUrl: true });
  }

  private urlParams(s: ListState): Params {
    const first = RIDE_DRIVERS_VIEWS[s.view][0];
    return {
      status: s.filter === first ? null : s.filter,
      q: s.q || null,
      page: s.page > 1 ? s.page : null,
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
