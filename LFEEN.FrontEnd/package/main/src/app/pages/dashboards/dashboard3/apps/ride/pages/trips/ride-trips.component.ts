import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatMenuModule } from '@angular/material/menu';
import { Subject, of } from 'rxjs';
// The admin's localized calendar (Arabic months and weekdays, RTL), as in the dashboard's period filter.
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { catchError, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import {
  RIDE_TRIP_LIVE_STATUSES, RIDE_TRIP_STATUSES, RIDE_TRIPS_RULES, RideTripListItem, RideTripsFilter, RideTripsGroup, RideTripsLive,
  RideTripsQuery,
} from '../../interfaces/ride-trips.model';
import { RIDE_TRIPS_LOCAL_DATA, RideTripsApi, RideTripsListMemory, rideCategoryName } from '../../services/ride-trips.service';
import { RideTripChatApi } from '../../services/ride-trip-chat.service';
import { parseRideTripsError } from '../../utils/ride-trips-errors';
import { daysInRange, isDay, riyadhToday, shiftDay } from '../../utils/ride-trips-normalize';
import { rideTripTime, rideTripStatusLabel, rideTripStatusTone, rideTripText } from './ride-trips-format';
import { RideRiyalComponent } from '../../components/ride-riyal.component';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';
export type RideTripsRange = 'today' | '7d' | '30d' | 'all' | 'custom';

export interface RideTripsListState {
  status: RideTripsFilter;
  range: RideTripsRange;
  /** Custom range only (yyyy-MM-dd, Riyadh). */
  from: string;
  to: string;
  q: string;
  page: number;
  size: number;
}

const SEARCH_DEBOUNCE_MS = 350;
const AUTO_REFRESH_MS = 30_000;
const CLOCK_MS = 15_000;
const RANGES: RideTripsRange[] = ['today', '7d', '30d', 'all', 'custom'];
const GROUPS: RideTripsGroup[] = ['all', 'live', 'ended'];

/** The live card's tiles, in the trip's order, with the key `live` uses for each and its icon. */
const LIVE_TILES: { status: string; field: keyof RideTripsLive; icon: string }[] = [
  { status: 'requested', field: 'requested', icon: 'clock' },
  { status: 'searching', field: 'searching', icon: 'radar' },
  { status: 'assigned', field: 'assigned', icon: 'user-check' },
  { status: 'arriving', field: 'arriving', icon: 'car' },
  { status: 'arrived', field: 'arrived', icon: 'map-pin' },
  { status: 'in_progress', field: 'inProgress', icon: 'route' },
];

/**
 * TAS-3596: Lfeen Ride trips for the admin (sidebar key ride-trips). Trips running now on top
 * (from `live`, not changed by the filters), then the list: group tabs (all / live / ended), a
 * single-status menu, a Riyadh-day range, a search (trip number, rider or captain name, plate) and
 * pages. Everything is kept in the URL. A row opens the trip (trips/:tripId). The old
 * ?tripId= link (global search) goes straight to the trip. RideTrips.View opens the page; the relay
 * answers 403 otherwise.
 */
@Component({
  selector: 'app-ride-trips',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, MatMenuModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-trips.component.html',
  styleUrl: './ride-trips.component.scss',
})
export class RideTripsComponent implements OnInit {
  private api = inject(RideTripsApi);
  /** TAS-3664: for the "Reports" tab's count only (best effort; absent in older setups). */
  private chatApi = inject(RideTripChatApi, { optional: true });
  private memory = inject(RideTripsListMemory);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_TRIPS_LOCAL_DATA;
  readonly rules = RIDE_TRIPS_RULES;
  readonly groups = GROUPS;
  readonly ranges = RANGES;
  readonly statuses = RIDE_TRIP_STATUSES;
  /** The status menu, in two groups. */
  readonly liveStatuses = RIDE_TRIP_STATUSES.filter((s) => RIDE_TRIP_LIVE_STATUSES.includes(s));
  readonly endedStatuses = RIDE_TRIP_STATUSES.filter((s) => !RIDE_TRIP_LIVE_STATUSES.includes(s));

  readonly status = signal<PageStatus>('loading');
  readonly listLoading = signal(true);
  readonly listError = signal<string | null>(null);
  readonly filterError = signal<string | null>(null);
  readonly rows = signal<RideTripListItem[]>([]);
  readonly total = signal(0);
  readonly totalPages = signal(1);
  readonly live = signal<RideTripsLive | null>(null);
  readonly state = signal<RideTripsListState>(defaultState());
  /** What the search box shows while typing (the URL catches up after the debounce). */
  readonly searchText = signal('');
  /** The custom range's inputs (sent when both are valid). */
  readonly fromText = signal('');
  readonly toText = signal('');
  readonly lastUpdated = signal<number | null>(null);
  /** TAS-3664: open reports on trip-chat messages (the "Reports" tab's badge); null = unknown. */
  readonly reportsOpen = signal<number | null>(null);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  /** The tab that is lit: a single status lights its group. */
  readonly group = computed<RideTripsGroup>(() => groupOf(this.state().status));
  /** The single status picked in the menu, or '' for "every status of the tab". */
  readonly singleStatus = computed(() => (GROUPS.includes(this.state().status as RideTripsGroup) ? '' : this.state().status));
  readonly hasFilters = computed(() => {
    const s = this.state();
    return s.status !== 'all' || s.range !== '7d' || !!s.q;
  });

  readonly liveTiles = computed(() => {
    const l = this.live();
    if (!l) return [];
    return LIVE_TILES.map((t) => {
      const count = l[t.field] ?? 0;
      return {
        status: t.status,
        icon: t.icon,
        tone: rideTripStatusTone(t.status),
        count,
        pct: l.total ? Math.round((count / l.total) * 100) : 0,
        on: this.state().status === t.status,
      };
    });
  });

  /** Page numbers to show: first, last, and two around the current page; 0 = a gap. */
  readonly pageList = computed(() => {
    const total = this.totalPages();
    const current = this.state().page;
    const wanted = new Set([1, total, current - 1, current, current + 1].filter((p) => p >= 1 && p <= total));
    const sorted = [...wanted].sort((a, b) => a - b);
    const out: number[] = [];
    sorted.forEach((p, i) => {
      if (i && p - sorted[i - 1] > 1) out.push(0);
      out.push(p);
    });
    return out;
  });

  /**
   * The page language as a signal: texts worked out in computed() (translate.instant, dates) read
   * it, so they redo themselves the moment the language changes, with no reload.
   */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  /**
   * "Forward" and "back" arrows by the page language (forward points left in Arabic, right in
   * English). Chosen here rather than flipped in CSS: the layout nests several [dir] elements, one of
   * them ltr even in Arabic, so a :host-context([dir='ltr']) flip turned the arrows the wrong way.
   */
  readonly forwardIcon = computed(() => (this.lang() === 'en' ? 'chevron-right' : 'chevron-left'));
  readonly backIcon = computed(() => (this.lang() === 'en' ? 'chevron-left' : 'chevron-right'));

  readonly rangeText = computed(() => {
    this.lang();
    const s = this.state();
    const q = queryOf(s, this.today());
    if (!q.from || !q.to) return this.translate.instant('d3.ride.trips.range.allTime');
    return q.from === q.to ? this.dayLabel(q.from) : `${this.dayLabel(q.from)} – ${this.dayLabel(q.to)}`;
  });

  readonly updatedText = computed(() => {
    this.lang();
    const at = this.lastUpdated();
    if (!at) return '';
    const seconds = Math.max(0, Math.round((this.now() - at) / 1000));
    return seconds < 60
      ? this.translate.instant('d3.ride.trips.updated.justNow')
      : this.translate.instant('d3.ride.trips.updated.minutes', { n: Math.round(seconds / 60) });
  });

  private readonly listQuery$ = new Subject<{ s: RideTripsListState; silent: boolean }>();
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setInterval> | undefined;
  private clockTimer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.searchTimer);
      clearInterval(this.refreshTimer);
      clearInterval(this.clockTimer);
    });
  }

  ngOnInit(): void {
    // The global search opens a trip as trips?tripId=…: go to the trip itself.
    const legacy = this.route.snapshot?.queryParamMap?.get('tripId');
    if (legacy) {
      this.router.navigate([legacy], { relativeTo: this.route, replaceUrl: true });
      return;
    }

    this.listQuery$
      .pipe(
        switchMap(({ s, silent }) => {
          if (!silent) {
            this.listLoading.set(true);
            this.listError.set(null);
          }
          return this.api.list(queryOf(s, this.today())).pipe(
            map((page) => ({ page, error: null as unknown, silent })),
            catchError((error) => of({ page: null, error, silent }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ page, error, silent }) => {
        this.listLoading.set(false);
        if (!page) {
          this.showError(error, silent);
          return;
        }
        this.status.set('ready');
        this.filterError.set(null);
        this.listError.set(null);
        this.rows.set(page.items);
        this.total.set(page.totalCount);
        this.totalPages.set(page.totalPages);
        if (page.live) this.live.set(page.live);
        this.lastUpdated.set(Date.now());
        this.now.set(Date.now());
        // A page past the end (rows removed meanwhile): go to the last one.
        if (!page.items.length && page.totalCount > 0 && this.state().page > page.totalPages) {
          this.navigate({ ...this.state(), page: page.totalPages });
        }
      });

    this.route.queryParamMap
      .pipe(
        map((p) => readTripsState(p)),
        distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((s) => {
        this.state.set(s);
        this.searchText.set(s.q);
        this.fromText.set(s.from);
        this.toText.set(s.to);
        this.memory.params.set(urlParams(s));
        this.listQuery$.next({ s, silent: false });
      });

    if (this.memory.categories() === null) {
      this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((list) => this.memory.categories.set(list));
    }

    // TAS-3664: the "Reports" tab's count (one row asked; a failure just hides the count).
    this.chatApi
      ?.reports({ status: 'open', page: 1, pageSize: 1 })
      .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe((page) => this.reportsOpen.set(page ? page.counts.open : null));

    // The relay answers names and texts in the request's language: ask again, quietly, when the
    // language changes (the rows stay on screen meanwhile), so no reload is needed.
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.status() === 'ready') this.listQuery$.next({ s: this.state(), silent: true });
    });

    this.refreshTimer = setInterval(() => this.autoRefresh(), AUTO_REFRESH_MS);
    this.clockTimer = setInterval(() => {
      this.now.set(Date.now());
      this.today.set(riyadhToday());
    }, CLOCK_MS);
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  refresh(): void {
    this.listQuery$.next({ s: this.state(), silent: this.rows().length > 0 });
  }

  retry(): void {
    this.status.set('loading');
    this.listQuery$.next({ s: this.state(), silent: false });
  }

  setGroup(group: RideTripsGroup): void {
    if (group === this.state().status) return;
    this.navigate({ ...this.state(), status: group, page: 1 });
  }

  /** A single status from the menu; '' goes back to the tab's every status. */
  setStatus(value: string): void {
    const status = (value || this.group()) as RideTripsFilter;
    this.navigate({ ...this.state(), status, page: 1 });
  }

  /** A live tile: shows only that status; again shows every live trip. */
  pickLive(status: string): void {
    const next = this.state().status === status ? 'live' : (status as RideTripsFilter);
    this.navigate({ ...this.state(), status: next, page: 1 });
  }

  setRange(range: RideTripsRange): void {
    const s = this.state();
    if (range === 'custom') {
      // Start from the range shown now, so the inputs aren't empty.
      const q = queryOf(s, this.today());
      const to = q.to || this.today();
      const from = q.from || shiftDay(to, -6);
      this.navigate({ ...s, range, from, to, page: 1 });
      return;
    }
    this.navigate({ ...s, range, from: '', to: '', page: 1 });
  }

  onCustomDate(which: 'from' | 'to', value: string): void {
    (which === 'from' ? this.fromText : this.toText).set(value);
    const from = which === 'from' ? value : this.fromText();
    const to = which === 'to' ? value : this.toText();
    const problem = rangeProblem(from, to);
    this.filterError.set(problem ? this.translate.instant(`d3.ride.trips.range.${problem}`) : null);
    if (!problem) this.navigate({ ...this.state(), range: 'custom', from, to, page: 1 });
  }

  onSearch(value: string): void {
    this.searchText.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      const q = value.trim().slice(0, RIDE_TRIPS_RULES.searchMax);
      if (q !== this.state().q) this.navigate({ ...this.state(), q, page: 1 });
    }, SEARCH_DEBOUNCE_MS);
  }

  clearSearch(): void {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    if (this.state().q) this.navigate({ ...this.state(), q: '', page: 1 });
  }

  clearFilters(): void {
    clearTimeout(this.searchTimer);
    this.filterError.set(null);
    this.navigate(defaultState());
  }

  goToPage(page: number): void {
    const p = Math.min(Math.max(1, page), this.totalPages());
    if (p === this.state().page) return;
    this.navigate({ ...this.state(), page: p });
    this.host.nativeElement.querySelector<HTMLElement>('.rt-table-card')?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  setPageSize(value: string): void {
    const size = Number(value);
    if (!(RIDE_TRIPS_RULES.pageSizes as readonly number[]).includes(size)) return;
    this.navigate({ ...this.state(), size, page: 1 });
  }

  open(row: RideTripListItem): void {
    this.router.navigate([row.tripId], { relativeTo: this.route });
  }

  /** TAS-3664: the "Reports" tab (trips/reports). */
  openReports(): void {
    this.router.navigate(['reports'], { relativeTo: this.route });
  }

  /** Arrow keys move between the tabs (WAI-ARIA tabs pattern). */
  onTabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const i = GROUPS.indexOf(this.group());
    const rtl = (this.host.nativeElement.closest('[dir]')?.getAttribute('dir') ?? document.dir) !== 'ltr';
    const forward = event.key === 'ArrowLeft' ? rtl : !rtl;
    const next = event.key === 'Home' ? GROUPS[0]
      : event.key === 'End' ? GROUPS[GROUPS.length - 1]
      : GROUPS[(i + (forward ? 1 : -1) + GROUPS.length) % GROUPS.length];
    this.setGroup(next);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-group="${next}"]`)?.focus());
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  statusLabel(key: string, text?: string | null): string {
    return rideTripStatusLabel(this.translate, key, text);
  }

  statusTone(key: string): string {
    return rideTripStatusTone(key);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  text(group: 'payment', key: string | null): string {
    return rideTripText(this.translate, group, key);
  }

  /** The category's real name from the categories list (a new category too), else its key. */
  categoryName(key: string | null): string {
    return rideCategoryName(this.memory.categories(), key, this.translate.currentLang);
  }

  fare(h: number | null): string {
    return h === null ? '—' : (h / 100).toFixed(2);
  }

  shortId(id: string): string {
    return id.replace(/-/g, '').slice(0, 8).toUpperCase();
  }

  count(n: number): string {
    return n.toLocaleString('en-US');
  }

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  /** "16 Dec" / «16 ديسمبر» for a yyyy-MM-dd day. */
  dayLabel(day: string): string {
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.listLoading()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.listQuery$.next({ s: this.state(), silent: true });
  }

  private showError(error: unknown, silent: boolean): void {
    const e = parseRideTripsError(error);
    if (e.target === 'unavailable' || e.target === 'forbidden') {
      this.status.set(e.target);
      return;
    }
    if (e.target === 'filter') {
      this.status.set('ready');
      this.filterError.set(this.translate.instant(e.messageKey));
      this.rows.set([]);
      return;
    }
    // A silent refresh that fails keeps what is on screen.
    if (silent && this.status() === 'ready') return;
    if (this.status() === 'loading') {
      this.status.set('error');
      return;
    }
    this.listError.set(this.translate.instant(e.messageKey));
  }

  private navigate(s: RideTripsListState): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: urlParams(s), replaceUrl: true });
  }
}

// ── State ↔ URL ───────────────────────────────────────────────────────────────

function defaultState(): RideTripsListState {
  return { status: 'all', range: '7d', from: '', to: '', q: '', page: 1, size: RIDE_TRIPS_RULES.pageSize };
}

function groupOf(status: RideTripsFilter): RideTripsGroup {
  if (GROUPS.includes(status as RideTripsGroup)) return status as RideTripsGroup;
  return RIDE_TRIP_LIVE_STATUSES.includes(status) ? 'live' : 'ended';
}

/** What is wrong with a custom range ('' = fine): order, length or format. */
export function rangeProblem(from: string, to: string): '' | 'invalid' | 'order' | 'tooLong' {
  if (!isDay(from) || !isDay(to)) return 'invalid';
  if (from > to) return 'order';
  if (daysInRange(from, to) > RIDE_TRIPS_RULES.rangeMaxDays) return 'tooLong';
  return '';
}

/** URL → list state; anything unknown falls back to the default. */
export function readTripsState(p: ParamMap): RideTripsListState {
  const d = defaultState();
  const status = p.get('status');
  const known = status && ([...GROUPS, ...RIDE_TRIP_STATUSES] as string[]).includes(status);
  const range = p.get('range') as RideTripsRange | null;
  const from = p.get('from') ?? '';
  const to = p.get('to') ?? '';
  const customOk = range === 'custom' && !rangeProblem(from, to);
  const size = Number(p.get('size'));
  return {
    status: known ? (status as RideTripsFilter) : d.status,
    range: range && RANGES.includes(range) && (range !== 'custom' || customOk) ? range : d.range,
    from: customOk ? from : '',
    to: customOk ? to : '',
    q: (p.get('q') ?? '').trim().slice(0, RIDE_TRIPS_RULES.searchMax),
    page: Math.max(1, parseInt(p.get('page') ?? '1', 10) || 1),
    size: (RIDE_TRIPS_RULES.pageSizes as readonly number[]).includes(size) ? size : d.size,
  };
}

/** List state → the relay's query (the range becomes Riyadh days). */
export function queryOf(s: RideTripsListState, today: string): RideTripsQuery {
  let from = '';
  let to = '';
  if (s.range === 'today') from = to = today;
  else if (s.range === '7d') { from = shiftDay(today, -6); to = today; }
  else if (s.range === '30d') { from = shiftDay(today, -29); to = today; }
  else if (s.range === 'custom') { from = s.from; to = s.to; }
  return { status: s.status, from, to, search: s.q, pageNumber: s.page, pageSize: s.size };
}

function urlParams(s: RideTripsListState): Params {
  const d = defaultState();
  return {
    status: s.status === d.status ? null : s.status,
    range: s.range === d.range ? null : s.range,
    from: s.range === 'custom' ? s.from : null,
    to: s.range === 'custom' ? s.to : null,
    q: s.q || null,
    page: s.page > 1 ? s.page : null,
    size: s.size === d.size ? null : s.size,
  };
}
