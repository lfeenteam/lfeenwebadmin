import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatMenuModule } from '@angular/material/menu';
import { Subject, Subscription, of, timer } from 'rxjs';
import { catchError, distinctUntilChanged, filter as rxFilter, map, switchMap } from 'rxjs/operators';
import {
  RIDE_DOCUMENTS_STATUSES, RIDE_DRIVERS_DEFAULT_FILTER, RIDE_DRIVERS_PAGE_SIZE, RIDE_DRIVERS_SEARCH_MAX, RIDE_DRIVERS_VIEWS, RideDocumentsStatus, RideDriverFilter, RideDriverListItem,
  RideDriverPage, RideDriverStatus, RideDriversSummary, RideDriversView,
} from '../../interfaces/ride-drivers.model';
import { RIDE_LIVE_RULES, RideLivePage } from '../../interfaces/ride-live-drivers.model';
import { RideVehicleCategory, RideZone } from '../../interfaces/ride-zones.model';
import { RideLiveDriversApi } from '../../services/ride-live-drivers.service';
import { RideZonesApi } from '../../services/ride-zones.service';
import { RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversQueue } from '../../services/ride-drivers.service';
import { RideApprovalsBadgeService } from '../../services/ride-approvals-badge.service';
import { parseRideDriversError } from '../../utils/ride-drivers-errors';
import { driverStatusDisplayKey } from '../../utils/ride-drivers-normalize';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';

/**
 * The statuses the relay counts (counts / statusCounts); it sends only those with captains.
 * TAS-3792: renewal_pending (a renewal waiting, any status) and closed are counted too, so their
 * tabs show 0 like the others instead of no number. TAS-3829: vehicle_change_pending is counted
 * too now. `all` is a total, not a status: shown when sent, never assumed 0.
 */
const COUNTED_STATUSES: readonly string[] = [
  'pending_review', 'rejected', 'renewal_pending', 'vehicle_change_pending', 'onboarding', 'approved', 'suspended', 'closed',
];

/**
 * A count from the relay's map: a counted status it left out is 0 once the map has arrived
 * (non-empty); anything else it didn't send (closed, all, …) stays unknown (null).
 */
export function countOf(counts: Partial<Record<string, number | null>>, key: string): number | null {
  const n = counts[key];
  if (n !== null && n !== undefined) return n;
  return Object.keys(counts).length > 0 && COUNTED_STATUSES.includes(key) ? 0 : null;
}

interface ListState {
  view: RideDriversView;
  filter: RideDriverFilter;
  q: string;
  /** Kept for old links (?page=); the list always starts at page 1 and grows with "Show more". */
  page: number;
  /** TAS-3849 (captains view only; always null in approvals): zone code, category key, documents state. */
  zone: string | null;
  category: string | null;
  docs: RideDocumentsStatus | null;
}

/** TAS-3849: the table's optional columns; each shows only when a loaded row has data for it. */
export interface RideDriversColumns {
  zone: boolean;
  vehicle: boolean;
  category: boolean;
  documents: boolean;
  rating: boolean;
  live: boolean;
}

/** A row's documents badge: valid, expiring in N days, or expired (with the document's type). */
export interface RideDocsBadge {
  tone: 'is-ok' | 'is-warn' | 'is-bad';
  text: string;
}

const SEARCH_DEBOUNCE_MS = 350;

/** A row's connection right now: from drivers/live; approved captains missing from it are offline. */
export type RideRowLive = 'online' | 'trip' | 'busy' | 'offline';

/** TAS-4157: approval tabs waiting on the team (the others wait on the captain: never "late"). */
const TEAM_QUEUES: ReadonlySet<RideDriverFilter> = new Set(['pending_review', 'renewal_pending', 'vehicle_change_pending']);
/** A request waiting on the team longer than this is late (as the dashboard's backlog alert). */
const LATE_MS = 24 * 3600 * 1000;
/** A renewal row names the nearest expiry (when the sent document is unknown) only within this many days. */
const NEAR_EXPIRY_DAYS = 60;

/**
 * TAS-4157: whole days from today (the viewer's calendar day) to a yyyy-MM-dd date: 0 today,
 * negative once past; null when there is no readable date.
 */
export function daysUntil(date: string | null, now: Date = new Date()): number | null {
  const m = date ? /^(\d{4})-(\d{2})-(\d{2})/.exec(date) : null;
  if (!m) return null;
  const target = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target - today) / 86400000);
}

/** TAS-4157: a request row's wait — since sent / sent back / started, or (unknown) the last update. */
export interface RideRequestWait {
  kind: 'waiting' | 'returned' | 'started' | 'updated';
  utc: string | null;
  late: boolean;
}

/** TAS-4157: a request row's middle column. */
export interface RideRequestView {
  icon: string;
  title: string;
  detail: string | null;
  tone?: 'is-warn' | 'is-bad' | null;
  pct?: number | null;
  clip?: boolean;
  fromCar?: string | null;
  toCar?: string | null;
}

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
  imports: [TranslateModule, TablerIconsModule, MatMenuModule, AppPluralPipe],
  templateUrl: './ride-drivers.component.html',
  styleUrl: './ride-drivers.component.scss',
})
export class RideDriversComponent implements OnInit {
  private api = inject(RideDriversApi);
  private queue = inject(RideDriversQueue);
  private approvalsBadge = inject(RideApprovalsBadgeService);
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
  readonly state = signal<ListState>({
    view: this.view, filter: RIDE_DRIVERS_DEFAULT_FILTER[this.view], q: '', page: 1, zone: null, category: null, docs: null,
  });
  /** What the search box shows while typing (the URL catches up after the debounce). */
  readonly searchText = signal('');
  /** BUG-5261: the search box stops at the relay's limit (like the trips page). */
  readonly searchMax = RIDE_DRIVERS_SEARCH_MAX;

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

  /**
   * The page's language as a signal (like the trips / pricing pages): computed values that pick a
   * name by language (zone names, the zone menu) follow a language switch without a reload.
   * translate.currentLang alone is not a signal, so a computed reading it kept the old language.
   */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  /** TAS-3849: drivers/summary for the cards; null until it answers, or when it can't (cards hide). */
  readonly summary = signal<RideDriversSummary | null>(null);
  /** TAS-3849: api/admin/ride/zones (every zone, active or not); empty without its permission. */
  private zonesApi = inject(RideZonesApi, { optional: true });
  readonly zones = signal<RideZone[]>([]);
  /** TAS-3849: the categories for the category filter (the drivers route's own list). */
  readonly categories = signal<RideVehicleCategory[]>([]);
  readonly docsStatuses = RIDE_DOCUMENTS_STATUSES;

  /**
   * Zone code → name: the zones API first (it has every zone), then the live summary's names for
   * any zone it misses (the only source when the zones API is not allowed).
   */
  private readonly zoneNames = computed(() => {
    const ar = this.lang() !== 'en';
    const pick = (z: { code: string; nameAr: string | null; nameEn: string | null }) =>
      (ar ? z.nameAr ?? z.nameEn : z.nameEn ?? z.nameAr) ?? z.code;
    const names = new Map<string, string>();
    for (const z of this.live()?.summary.zones ?? []) names.set(z.code, pick(z));
    for (const z of this.zones()) if (z?.code) names.set(z.code, pick(z));
    return names;
  });
  /** The zone filter's options, by name. */
  readonly zoneOptions = computed(() =>
    [...this.zoneNames().entries()].map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name, this.lang() === 'en' ? 'en' : 'ar')));

  /** TAS-3849: which optional columns have data in the loaded rows (an empty column is hidden). */
  readonly columns = computed<RideDriversColumns>(() => {
    const list = this.rows();
    const any = (f: (r: RideDriverListItem) => unknown) => list.some((r) => {
      const v = f(r);
      return v !== null && v !== undefined && v !== '';
    });
    return {
      zone: any((r) => r.cityZoneCode),
      vehicle: any((r) => r.plateNumber ?? r.vehicleLabel),
      category: any((r) => r.categoryKey ?? r.categoryNameAr ?? r.categoryNameEn),
      documents: any((r) => r.documentsStatus ?? r.documentsPercent),
      rating: any((r) => r.rating ?? r.tripCount),
      live: !!this.live() || list.some((r) => r.availability !== null && r.availability !== undefined),
    };
  });
  /** A filter other than the tab and the search is on. */
  readonly hasExtraFilters = computed(() => {
    const s = this.state();
    return !!(s.zone || s.category || s.docs);
  });
  private liveStarted = false;
  private extrasStarted = false;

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
          return this.api.list(this.query(s, 1)).pipe(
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
        distinctUntilChanged((a, b) =>
          a.view === b.view && a.filter === b.filter && a.q === b.q && a.zone === b.zone && a.category === b.category && a.docs === b.docs),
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
      this.startExtras();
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
          this.startExtras();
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

  /**
   * TAS-3849 (captains view): drivers/summary, the zones and the categories, once each. Any of
   * them failing (no permission, older relay) only hides what it feeds: the cards, or a filter.
   */
  private startExtras(): void {
    if (this.extrasStarted) return;
    this.extrasStarted = true;
    // TAS-4157: approval requests need only the zone names (the city under the captain's name).
    if (this.isCaptains) {
      this.api
        .summary()
        .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe((s) => this.summary.set(s));
    }
    this.zonesApi
      ?.listZones()
      .pipe(catchError(() => of([] as RideZone[])), takeUntilDestroyed(this.destroyRef))
      .subscribe((z) => this.zones.set(Array.isArray(z) ? z : []));
    if (!this.isCaptains) return;
    this.api
      .vehicleCategories()
      .pipe(catchError(() => of([] as RideVehicleCategory[])), takeUntilDestroyed(this.destroyRef))
      .subscribe((c) => this.categories.set([...c].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))));
  }

  /**
   * The row's connection now, or null when it doesn't apply (not approved, or nothing known).
   * The list's own availability (availabilityKey, every captain) comes first; drivers/live then
   * only tells "on a trip" (busy with a trip id) from just busy. Without it, drivers/live decides
   * alone as before: an approved captain missing from it is offline.
   */
  liveOf(r: RideDriverListItem): RideRowLive | null {
    if (r.statusKey !== 'approved') return null;
    const d = this.live() ? this.liveById().get(r.driverId) : undefined;
    if (r.availability) {
      if (r.availability !== 'busy') return r.availability;
      return d?.currentTripId ? 'trip' : 'busy';
    }
    if (!this.live()) return null;
    if (!d) return 'offline';
    // "On a trip" only with a trip id; busy without one is just busy.
    return d.availability === 'busy' ? (d.currentTripId ? 'trip' : 'busy') : 'online';
  }

  categoryOf(r: RideDriverListItem): string | null {
    const ar = this.translate.currentLang !== 'en';
    return (ar ? r.categoryNameAr ?? r.categoryNameEn : r.categoryNameEn ?? r.categoryNameAr) ?? r.categoryKey;
  }

  /**
   * TAS-3849: the documents badge from documentsStatus and the nearest expiry: "valid", "<doc>
   * expires in N days" or "<doc> expired". null when the relay doesn't send the state (the
   * completion bar shows instead).
   */
  docsBadge(r: RideDriverListItem): RideDocsBadge | null {
    if (!r.documentsStatus) return null;
    if (r.documentsStatus === 'valid') return { tone: 'is-ok', text: this.translate.instant('d3.ride.drivers.board.docs.valid') };
    const doc = r.nearestExpiryDocType ? this.docName(r.nearestExpiryDocType) : null;
    const prefix = doc ? 'withDoc' : 'noDoc';
    if (r.documentsStatus === 'expired') {
      return { tone: 'is-bad', text: this.translate.instant(`d3.ride.drivers.board.docs.expired.${prefix}`, { doc }) };
    }
    const days = r.nearestExpiresInDays;
    const text = days === null
      ? this.translate.instant(`d3.ride.drivers.board.docs.expiring.${prefix}`, { doc })
      : days <= 0
        ? this.translate.instant(`d3.ride.drivers.board.docs.today.${prefix}`, { doc })
        : translatePlural(this.translate, `d3.ride.drivers.board.docs.in.${prefix}`, days, { doc });
    return { tone: 'is-warn', text };
  }

  // ── Approval requests: one row = captain · request · wait · action (TAS-4157) ──────────────

  /** Whose move it is: the team's (review / renewal / car), or the captain's (fix, finish sign-up). */
  onTeam(filter: RideDriverFilter = this.state().filter): boolean {
    return TEAM_QUEUES.has(filter);
  }

  /**
   * When the wait starts. Renewals and car requests count from the request itself
   * (requestSubmittedAtUtc); until the backend sends it, the row shows the last update instead,
   * labelled as such, so an approved captain doesn't look late since his approval.
   */
  waitOf(r: RideDriverListItem): RideRequestWait {
    const f = this.state().filter;
    const exactOnly = f === 'renewal_pending' || f === 'vehicle_change_pending';
    const sent = r.requestSubmittedAtUtc ?? (exactOnly ? null : r.atUtc);
    if (sent) {
      const kind = f === 'rejected' ? 'returned' : f === 'onboarding' ? 'started' : 'waiting';
      return { kind, utc: sent, late: this.onTeam(f) && Date.now() - new Date(sent).getTime() > LATE_MS };
    }
    return { kind: 'updated', utc: r.atUtc, late: false };
  }

  /** The request column: a title and one detail line, by tab; each part only when it is known. */
  requestOf(r: RideDriverListItem): RideRequestView {
    const t = (key: string, params?: object) => this.translate.instant(`d3.ride.drivers.queue.${key}`, params);
    switch (this.state().filter) {
      case 'pending_review':
        return { icon: 'user-plus', title: t('new'), pct: r.documentsPercent, detail: r.documentsPercent === null ? null : t('docsPct', { n: r.documentsPercent }) };
      case 'rejected':
        return { icon: 'file-alert', title: t('returned'), detail: r.returnReason ?? null, clip: true };
      case 'renewal_pending': {
        const doc = r.renewalDocType ?? null;
        const title = doc ? t('renewalOf', { doc: this.docName(doc) }) : t('renewal');
        // The sent document's current copy, when the backend says when it expires (exact).
        const currentDays = doc ? daysUntil(r.renewalCurrentExpiresOn ?? null) : null;
        // Otherwise the nearest expiry describes the sent document only when it is that one (or unknown).
        const sameDoc = !doc || doc === r.nearestExpiryDocType;
        const days = currentDays ?? (sameDoc ? r.nearestExpiresInDays : null);
        const expiryDoc = currentDays !== null ? doc : r.nearestExpiryDocType;
        // A far expiry ("in 4,368 days") says nothing to the reviewer: only the near or past ones.
        if (days === null || !expiryDoc || days > NEAR_EXPIRY_DAYS) return { icon: 'file-certificate', title, detail: null };
        const docName = this.docName(expiryDoc);
        const detail = days < 0
          ? translatePlural(this.translate, doc ? 'd3.ride.drivers.queue.expiredAgo' : 'd3.ride.drivers.queue.nearestExpiredAgo', -days, { doc: docName })
          : days === 0
            ? t(doc ? 'expiresToday' : 'nearestToday', { doc: docName })
            : translatePlural(this.translate, doc ? 'd3.ride.drivers.queue.expiresIn' : 'd3.ride.drivers.queue.nearestIn', days, { doc: docName });
        return { icon: 'file-certificate', title, detail, tone: days < 0 ? 'is-bad' : days <= 7 ? 'is-warn' : null };
      }
      case 'vehicle_change_pending': {
        const nv = r.newVehicle ?? null;
        const title = nv?.kind === 'replace' ? t('carReplace') : nv?.kind === 'edit' ? t('carEdit') : nv?.kind === 'add' ? t('carAdd') : t('carRequest');
        const toCar = [nv?.label, nv?.plateNumber].filter(Boolean).join(' · ') || null;
        // Adding a car keeps the current one: show only the new car, no "old → new" arrow.
        return { icon: 'car', title, detail: null, fromCar: nv?.kind === 'add' ? null : r.vehicleLabel, toCar };
      }
      case 'onboarding':
        return { icon: 'user-plus', title: t('onboarding'), pct: r.documentsPercent, detail: r.documentsPercent === null ? null : t('docsPct', { n: r.documentsPercent }) };
      default:
        return { icon: 'file-text', title: '', detail: null };
    }
  }

  /** The line above the list: how many, the oldest wait, and how many passed 24 h (when all loaded). */
  readonly queueSummary = computed(() => {
    const rows = this.rows();
    if (this.isCaptains || !rows.length) return null;
    const waits = rows.map((r) => this.waitOf(r)).filter((w) => w.kind !== 'updated' && w.utc);
    const oldest = waits.reduce<string | null>((o, w) => (!o || w.utc! < o ? w.utc : o), null);
    return {
      total: this.total() ?? rows.length,
      oldest,
      late: this.hasMore() ? null : waits.filter((w) => w.late).length,
    };
  });

  /** How long since (a duration: "يومين" / "2 days"), for "ينتظر منذ يومين". */
  span(utc: string | null): string {
    const t = utc ? new Date(utc).getTime() : NaN;
    if (Number.isNaN(t)) return '';
    const minutes = Math.max(1, Math.round((Date.now() - t) / 60000));
    if (minutes < 60) return translatePlural(this.translate, 'd3.ride.drivers.queue.span.minutes', minutes);
    const hours = Math.round(minutes / 60);
    if (hours < 24) return translatePlural(this.translate, 'd3.ride.drivers.queue.span.hours', hours);
    return translatePlural(this.translate, 'd3.ride.drivers.queue.span.days', Math.round(hours / 24));
  }

  /** The time column's value: a duration in Arabic (under "ينتظر منذ / أُعيد قبل…"); English says "ago" except while waiting. */
  waitText(w: RideRequestWait): string {
    return w.kind === 'waiting' || this.translate.currentLang !== 'en' ? this.span(w.utc) : this.ago(w.utc);
  }

  /** A Saudi plate as two boxes (letters | numbers), like the plate itself; null = show it as sent. */
  plateParts(plate: string | null): { letters: string; digits: string } | null {
    if (!plate) return null;
    const digits = (plate.match(/[0-9٠-٩]+/g) ?? []).join('');
    const letters = plate.replace(/[0-9٠-٩]/g, '').trim().replace(/\s+/g, ' ');
    return digits && letters ? { letters, digits } : null;
  }

  /** The city under a request's captain: the zone's name only (never its raw code). */
  cityName(code: string | null): string | null {
    return code ? this.zoneNames().get(code) ?? null : null;
  }

  /** A document type's name (d3.ride.drivers.docs.*), or the type itself when unknown. */
  docName(type: string): string {
    const key = `d3.ride.drivers.docs.${type}`;
    const text = this.translate.instant(key);
    return text === key ? type : text;
  }

  /** "4.8" with one decimal, or null. */
  ratingText(r: RideDriverListItem): string | null {
    return r.rating === null ? null : r.rating.toFixed(1);
  }

  /** Card numbers as the page shows them (Latin digits, grouped); null = not sent. */
  fmt(n: number | null | undefined): string {
    return n === null || n === undefined ? '—' : n.toLocaleString('en-US');
  }

  /** TAS-3849: the zone / category / documents filters, kept in the URL like the tab. */
  setExtraFilter(kind: 'zone' | 'category' | 'docs', value: string): void {
    const v = value || null;
    const s = this.state();
    if (kind === 'docs') {
      const docs = v && (RIDE_DOCUMENTS_STATUSES as readonly string[]).includes(v) ? (v as RideDocumentsStatus) : null;
      if (docs !== s.docs) this.navigate({ ...s, docs });
      return;
    }
    if (v !== s[kind]) this.navigate({ ...s, [kind]: v });
  }

  /** A category filter option's name in the page's language. */
  categoryLabel(c: RideVehicleCategory): string {
    const en = this.translate.currentLang === 'en';
    return (en ? c.nameEn || c.nameAr : c.nameAr || c.nameEn) || c.key;
  }

  /** The chosen category's name, or its key when the categories haven't loaded (a link from elsewhere). */
  categoryKeyLabel(key: string): string {
    const c = this.categories().find((x) => x.key === key);
    return c ? this.categoryLabel(c) : key;
  }

  clearExtraFilters(): void {
    if (this.hasExtraFilters()) this.navigate({ ...this.state(), zone: null, category: null, docs: null });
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
      .list(this.query(s, next))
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
    const text = value.slice(0, this.searchMax);
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      const q = text.trim();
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
    const n = countOf(this.counts(), filter);
    return n === null ? null : n.toLocaleString('en-US');
  }

  /** A status's count in drivers/summary: the relay leaves out statuses with no captains (0). */
  sumCount(status: RideDriverStatus): number | null {
    const sm = this.summary();
    return sm ? countOf(sm.statusCounts, status) : null;
  }

  statusTone(statusKey: string): string {
    switch (statusKey) {
      case 'approved': return 'is-ok';
      case 'rejected': case 'suspended': case 'account_inactive': return 'is-bad';
      case 'pending_review': return 'is-info';
      default: return '';
    }
  }

  /** BUG-5289: `account_inactive` reads "account blocked", or "account deleted" when Core says Deleted. */
  statusLabel(statusKey: string, accountStatus?: string | null): string {
    const key = `d3.ride.drivers.status.${driverStatusDisplayKey(statusKey, accountStatus)}`;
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
    // TAS-3829: the sidebar's «طلبات الاعتماد» count takes the same numbers (when not narrowed
    // by the captains view's zone / category / documents filters).
    if (page.counts && !s.zone && !s.category && !s.docs) this.approvalsBadge.accept(page.counts);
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

  /** The list request for a state; the extra filters go only when set (approvals never has them). */
  private query(s: ListState, pageNumber: number) {
    return {
      status: s.filter, search: s.q, pageNumber, pageSize: this.pageSize,
      ...(s.zone ? { zone: s.zone } : {}),
      ...(s.category ? { category: s.category } : {}),
      ...(s.docs ? { documents: s.docs } : {}),
    };
  }

  private urlParams(s: ListState): Params {
    return {
      status: s.filter === RIDE_DRIVERS_DEFAULT_FILTER[s.view] ? null : s.filter,
      q: s.q || null,
      zone: s.zone || null,
      category: s.category || null,
      docs: s.docs || null,
      page: null,
    };
  }
}

/**
 * URL → list state for the page's view; an unknown status falls back to the view's first filter.
 * TAS-3849: zone / category / docs are read for the captains view only (approvals has no such
 * filters); an unknown documents state is dropped.
 */
export function readState(p: ParamMap, view: RideDriversView): ListState {
  const filters = RIDE_DRIVERS_VIEWS[view];
  const raw = p.get('status') as RideDriverFilter | null;
  const filter = raw && filters.includes(raw) ? raw : RIDE_DRIVERS_DEFAULT_FILTER[view];
  const page = Math.max(1, parseInt(p.get('page') ?? '1', 10) || 1);
  const captains = view === 'captains';
  const text = (key: string): string | null => (captains ? (p.get(key) ?? '').trim() || null : null);
  const docsRaw = text('docs');
  const docs = docsRaw && (RIDE_DOCUMENTS_STATUSES as readonly string[]).includes(docsRaw) ? (docsRaw as RideDocumentsStatus) : null;
  // BUG-5261: a link with a longer ?q= is cut to the relay's limit (it would answer 400).
  const q = (p.get('q') ?? '').trim().slice(0, RIDE_DRIVERS_SEARCH_MAX).trim();
  return { view, filter, q, page, zone: text('zone'), category: text('category'), docs };
}
