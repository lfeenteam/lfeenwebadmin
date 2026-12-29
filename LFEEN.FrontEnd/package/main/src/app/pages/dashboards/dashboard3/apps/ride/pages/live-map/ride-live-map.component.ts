import { Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { HttpErrorResponse } from '@angular/common/http';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import {
  RIDE_LIVE_FILTERS, RIDE_LIVE_NO_ZONE, RIDE_LIVE_RULES, RideLiveBounds, RideLiveDriver, RideLiveFilter, RideLiveMapAnswer,
  RideLiveMapPoint, RideLivePage, RideLiveSummary, RideLiveZonesPage,
} from '../../interfaces/ride-live-drivers.model';
import { RideTripDetail } from '../../interfaces/ride-trips.model';
import { RIDE_LIVE_LOCAL_DATA, RideLiveDriversApi } from '../../services/ride-live-drivers.service';import { RideTripsApi } from '../../services/ride-trips.service';
import { parseRideLiveError } from '../../utils/ride-live-drivers-errors';
import { liveDriverName, liveName, mapAnswerFromLivePage, pageZones } from '../../utils/ride-live-drivers-normalize';
import { shortRef } from '../../utils/ride-safety-normalize';
import { rideTripStatusLabel } from '../trips/ride-trips-format';
import { LiveMapPin, LiveMapPoint, RideLiveMapCanvasComponent } from './ride-live-map-canvas.component';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** Names show above every car up to this many captains on the map; beyond, only the chosen one's. */
const NAMES_UP_TO = 25;
/** Rows per page of the captains table. */
const LIST_SIZE = 10;
/** The pause after typing before the search is sent. */
const SEARCH_DELAY_MS = 400;
/** Captains read when looking up a captain chosen on the map by name (matched by id). */
const DETAIL_SIZE = 50;

const ZONE_CODE = /^[A-Za-z0-9_-]{1,64}$/;

/** ?status= and ?zone= of the page; unknown values open every captain. */
export function readLiveState(p: Params): { status: RideLiveFilter; zone: string | null } {
  const status = (RIDE_LIVE_FILTERS as readonly string[]).includes(p['status']) ? (p['status'] as RideLiveFilter) : 'all';
  const zone = typeof p['zone'] === 'string' && ZONE_CODE.test(p['zone']) ? p['zone'] : null;
  return { status, zone };
}

/** "3 s ago" / "2 min ago" from a number of seconds. */
export function agoKey(seconds: number): { key: string; n: number } {
  return seconds < 60 ? { key: 'seconds', n: seconds } : { key: 'minutes', n: Math.floor(seconds / 60) };
}

/**
 * TAS-3861: the relay has no such endpoint (an admin API from before TAS-3861). The page then keeps
 * working the old way: the map from drivers/live (200 captains), the zones from its summary.
 */
export function isMissingEndpoint(err: unknown): boolean {
  if (!(err instanceof HttpErrorResponse) || (err.status !== 404 && err.status !== 405)) return false;
  return err.error?.errorCode !== 'RIDE_ADMIN_NOT_CONFIGURED';
}

/** Two views the same to ~10 m: a map that settles again on the same place asks nothing. */
export function sameBounds(a: RideLiveBounds | null, b: RideLiveBounds | null): boolean {
  if (!a || !b) return a === b;
  const r = (n: number) => Math.round(n * 1e4);
  return r(a.north) === r(b.north) && r(a.south) === r(b.south) && r(a.east) === r(b.east) && r(a.west) === r(b.west);
}

/** Saudi plate letters and the Latin letters printed under them. */
const PLATE_LATIN: Record<string, string> = {
  'ا': 'A', 'أ': 'A', 'ب': 'B', 'ح': 'J', 'د': 'D', 'ر': 'R', 'س': 'S', 'ص': 'X', 'ط': 'T', 'ع': 'E',
  'ق': 'G', 'ك': 'K', 'ل': 'L', 'م': 'Z', 'ن': 'N', 'ه': 'H', 'هـ': 'H', 'و': 'U', 'ى': 'V', 'ي': 'V',
};
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export interface PlateParts {
  arLetters: string;
  latinLetters: string;
  digits: string;
  arDigits: string;
}

/**
 * A Saudi plate as its four printed parts, from the relay's text ("ت ر ك 6634": letters, then 1–4
 * digits, in any order). Null when the text isn't a plate of that shape; the page then shows it as is.
 */
export function plateParts(plate: string | null): PlateParts | null {
  const text = (plate ?? '').trim();
  const digits = (text.match(/[0-9٠-٩]/g) ?? []).join('').replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
  const letters = text.replace(/[0-9٠-٩\s-]/g, '').match(/هـ|[ء-ي]/g) ?? [];
  if (!digits || digits.length > 4 || !letters.length || letters.length > 3 || letters.some((l) => !PLATE_LATIN[l])) return null;
  return {
    arLetters: letters.join(' '),
    // Printed left to right under the Arabic letters, which read right to left.
    latinLetters: letters.map((l) => PLATE_LATIN[l]).reverse().join(' '),
    digits: digits.split('').join(' '),
    arDigits: digits.replace(/\d/g, (d) => AR_DIGITS[+d]).split('').join(' '),
  };
}

/** Points of the online-captains trend kept while the page is open (one per answer: 48 ≈ 12 minutes at 15 s). */
const TREND_POINTS = 48;

/** A captain known only from their map point (while their details load, or if they fail). */
function pointDriver(p: RideLiveMapPoint): RideLiveDriver {
  return {
    driverId: p.driverId, userId: null, nameAr: p.nameAr, nameEn: p.nameEn, availability: p.availability,
    availabilityChangedAtUtc: null, latitude: p.latitude, longitude: p.longitude, headingDegrees: p.headingDegrees,
    speedKmh: null, accuracyMeters: null, locationRecordedAtUtc: null, heardAtUtc: null, heardSecondsAgo: null,
    isStale: p.isStale, zoneCode: null, zoneNameAr: null, zoneNameEn: null, plateNumber: null, vehicleMake: null,
    vehicleModel: null, vehicleColor: null, categoryKey: null, categoryNameAr: null, categoryNameEn: null, currentTripId: null,
  };
}

interface TripState {
  tripId: string;
  state: 'loading' | 'ready' | 'failed';
  detail: RideTripDetail | null;
}

/** The full row of a captain chosen on the map who isn't on the table's page. */
interface DetailState {
  id: string;
  state: 'loading' | 'ready' | 'failed';
  driver: RideLiveDriver | null;
}

/**
 * TAS-3542: Lfeen Ride's live operations map (sidebar key ride-live-drivers, route
 * /d3/ride/operations-map). Read only. Four counts (working, online, on a trip, not heard from
 * for 30 s) that also filter the map; Google Maps with every working captain; a side panel with
 * the chosen captain (and their trip when busy) or, with nobody chosen, the zones. Reloads every
 * 15 s while visible; a failed reload keeps the last answer on screen.
 *
 * TAS-3861: three requests, one each:
 * - drivers/live (10 per page): the counts and the captains table.
 * - drivers/live/map: the cars. First for the whole filter (the map frames them), then, each time
 *   the map stops moving, for the part on screen only (after a short pause, one request at a time).
 * - drivers/live/zones: the side panel's zones, paged and searched by the relay.
 * Without the two new endpoints (404) the page falls back to drivers/live as before.
 */
@Component({
  selector: 'app-ride-live-map',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule, MatMenuModule, RideLiveMapCanvasComponent, RideRiyalComponent],
  templateUrl: './ride-live-map.component.html',
  styleUrl: './ride-live-map.component.scss',
})
export class RideLiveMapComponent implements OnInit {
  private api = inject(RideLiveDriversApi);
  private trips = inject(RideTripsApi, { optional: true });
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly localData = RIDE_LIVE_LOCAL_DATA;
  readonly noZone = RIDE_LIVE_NO_ZONE;
  /** The map's legend chips; each one filters like its card. */
  readonly legend = ['online', 'busy', 'stale'] as const;
  readonly staleSeconds = computed(() => this.data()?.staleAfterSeconds ?? RIDE_LIVE_RULES.staleAfterSeconds);

  readonly status = signal<PageStatus>('loading');
  readonly data = signal<RideLivePage | null>(null);
  readonly filter = signal<RideLiveFilter>('all');
  readonly zone = signal<string | null>(null);
  readonly refreshing = signal(false);
  /** The last background reload failed: the page shows the last answer and says since when. */
  readonly stale = signal(false);
  /** When the shown answer arrived (this browser's clock). */
  readonly loadedAt = signal(0);
  /** Ticks every second for the "x s ago" texts. */
  readonly now = signal(Date.now());
  readonly selectedId = signal<string | null>(null);
  readonly trip = signal<TripState | null>(null);
  /** The side panel's tab while nobody is chosen. */
  readonly sideTab = signal<'captains' | 'zones'>('captains');
  /** Online captains (summary.total) at each answer since the page opened, oldest first. */
  readonly history = signal<number[]>([]);

  /** The trend line under the online count: needs three answers; built here, the relay keeps no history. */
  readonly trend = computed(() => {
    const h = this.history();
    if (h.length < 3) return null;
    const min = Math.min(...h) - 1;
    const max = Math.max(...h) + 1;
    const x = (i: number) => 2 + (i / (h.length - 1)) * 96;
    const y = (v: number) => 26 - ((v - min) / (max - min)) * 22;
    const points = h.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const delta = h[h.length - 1] - h[0];
    return {
      points,
      area: `2,28 ${points} 98,28`,
      endX: x(h.length - 1).toFixed(1),
      endY: y(h[h.length - 1]).toFixed(1),
      delta: delta > 0 ? `+${delta}` : delta < 0 ? `−${Math.abs(delta)}` : '',
      minutes: Math.max(1, Math.round(((h.length - 1) * RIDE_LIVE_RULES.refreshMs) / 60_000)),
    };
  });

  /** The chosen busy captain's drop-off, for the dashed line on the map (from the trip they are on). */
  readonly dropoff = computed<LiveMapPoint | null>(() => {
    const d = this.selected();
    const t = this.trip();
    if (!d || d.availability !== 'busy' || !t?.detail || t.tripId !== d.currentTripId) return null;
    const p = t.detail.trip.dropoff;
    return p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) ? { lat: p.latitude, lng: p.longitude } : null;
  });

  readonly summary = computed<RideLiveSummary>(() => this.data()?.summary
    ?? { total: 0, online: 0, busy: 0, stale: 0, noLocation: 0, outsideZones: 0, zones: [] });
  // ── The map: drivers/live/map (TAS-3861) ────────────────────────────────────
  /** The filters as one key; the map frames itself again when its answer's key changes. */
  readonly queryKey = computed(() => `${this.filter()}|${this.zone() ?? ''}|${this.search()}`);
  /** The cars of the shown answer. */
  readonly points = signal<RideLiveMapPoint[]>([]);
  /** The filters the shown points were asked with (given to the map as its frame key). */
  readonly pointsKey = signal('');
  /** More captains matched than the answer holds: a note asks to zoom in. */
  readonly truncated = signal(false);
  /** The shown points are for the part of the map on screen, not the whole filter. */
  readonly bounded = signal(false);
  /** The shown points answer the current filters (not a previous filter's, still on screen while loading). */
  readonly mapCurrent = computed(() => this.pointsKey() === this.queryKey());
  /** drivers/live/map is missing: the map reads drivers/live's 200 as before TAS-3861. */
  private legacyMap = false;
  /** The part on screen, for the filters it was framed with. */
  private view: { key: string; bounds: RideLiveBounds | null } | null = null;
  private viewTimer: ReturnType<typeof setTimeout> | undefined;

  /** Every car of the answer, plus the chosen captain when their car is outside it (chosen from the table). */
  readonly pins = computed<LiveMapPin[]>(() => {
    const list: LiveMapPin[] = this.points().map((p) => ({
      id: p.driverId, lat: p.latitude, lng: p.longitude, name: this.name(p), tone: p.isStale ? 'stale' : p.availability, heading: p.headingDegrees,
    }));
    const d = this.selected();
    if (d && d.latitude !== null && d.longitude !== null && !list.some((p) => p.id === d.driverId)) {
      list.push({ id: d.driverId, lat: d.latitude, lng: d.longitude, name: this.name(d), tone: d.isStale ? 'stale' : d.availability, heading: d.headingDegrees });
    }
    return list;
  });
  readonly showNames = computed(() => this.pins().length <= NAMES_UP_TO);
  /**
   * Working captains without a location (not on the map, listed in the table). Only known for
   * every captain (the summary), so said only without a filter.
   */
  readonly withoutLocation = computed(() => (this.filter() === 'all' && !this.zone() && !this.search() ? this.summary().noLocation : 0));

  // ── The chosen captain ──────────────────────────────────────────────────────
  /** A captain chosen on the map who isn't on the table's page: their full row, looked up by name. */
  readonly detail = signal<DetailState | null>(null);
  /** The chosen captain: the table's row, else the looked-up row, else what their map point says. */
  readonly selected = computed<RideLiveDriver | null>(() => {
    const id = this.selectedId();
    if (!id) return null;
    const row = this.rows().find((d) => d.driverId === id);
    if (row) return row;
    const det = this.detail();
    if (det?.id === id && det.driver) return det.driver;
    const p = this.points().find((x) => x.driverId === id);
    return p ? pointDriver(p) : null;
  });
  /** Only the map point is known (details loading or failed): the panel shows less. */
  readonly selectedPartial = computed(() => {
    const id = this.selectedId();
    if (!id || this.rows().some((d) => d.driverId === id)) return false;
    const det = this.detail();
    return !(det?.id === id && det.driver);
  });
  readonly detailFailed = computed(() => {
    const det = this.detail();
    return !!det && det.id === this.selectedId() && det.state === 'failed';
  });

  // ── The captains table under the map: paged by the relay (10 per page) ───────
  readonly searchMax = RIDE_LIVE_RULES.searchMax;
  /** What the admin types; sent to the relay (it filters the map too) after a short pause. */
  readonly searchText = signal('');
  /** The search the shown answer was asked with. */
  readonly search = signal('');
  readonly listPage = signal(1);
  /** The table's own answer: same filters as the map, its own page. */
  readonly table = signal<RideLivePage | null>(null);
  readonly tableLoading = signal(false);
  readonly rows = computed(() => this.table()?.items ?? []);
  readonly listPages = computed(() => this.table()?.totalPages ?? 1);
  readonly listTotal = computed(() => this.table()?.totalCount ?? 0);
  readonly rowsFrom = computed(() => ((this.table()?.pageNumber ?? 1) - 1) * LIST_SIZE + 1);
  readonly rowsTo = computed(() => this.rowsFrom() + this.rows().length - 1);

  // ── Zones in the side panel: drivers/live/zones, paged and searched by the relay (TAS-3861) ──
  readonly zoneSearchText = signal('');
  /** The zone search the shown page was asked with. */
  readonly zoneSearch = signal('');
  readonly zonePage = signal(1);
  readonly zonesLoading = signal(false);
  private readonly zonesAnswer = signal<RideLiveZonesPage | null>(null);
  /** drivers/live/zones is missing: the page is made here from drivers/live's summary.zones, as before. */
  private readonly zonesLegacy = signal(false);
  /** The relay's page; until it answers (or without the endpoint), the same rules over the summary's zones. */
  readonly zones = computed<RideLiveZonesPage>(() => {
    const answer = this.zonesAnswer();
    if (answer && !this.zonesLegacy()) return answer;
    return pageZones(this.summary().zones, { pageNumber: this.zonePage(), pageSize: RIDE_LIVE_RULES.zonesPageSize, search: this.zoneSearch() });
  });
  readonly zonesFrom = computed(() => (this.zones().pageNumber - 1) * this.zones().pageSize + 1);
  readonly zonesTo = computed(() => this.zonesFrom() + this.zones().items.length - 1);

  private readonly mapBox = viewChild<ElementRef<HTMLElement>>('mapBox');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private zoneSearchTimer: ReturnType<typeof setTimeout> | undefined;

  readonly cards = computed(() => {
    const s = this.summary();
    const pct = s.total ? Math.round((s.busy / s.total) * 100) : 0;
    return [
      { key: 'all' as const, value: s.total, icon: 'users', hint: this.translate.instant('d3.ride.liveMap.cards.allHint') },
      { key: 'online' as const, value: s.online, icon: 'circle-check', hint: this.translate.instant('d3.ride.liveMap.cards.onlineHint') },
      { key: 'busy' as const, value: s.busy, icon: 'car', hint: this.translate.instant('d3.ride.liveMap.cards.busyHint', { pct }) },
      { key: 'stale' as const, value: s.stale, icon: 'wifi-off', hint: this.translate.instant('d3.ride.liveMap.cards.staleHint', { n: this.staleSeconds() }) },
    ];
  });

  readonly zoneLabel = computed(() => {
    const code = this.zone();
    if (!code) return this.translate.instant('d3.ride.liveMap.zone.all');
    if (code === RIDE_LIVE_NO_ZONE) return this.translate.instant('d3.ride.liveMap.zone.none');
    const z = this.summary().zones.find((x) => x.code === code) ?? this.zonesAnswer()?.items.find((x) => x.code === code);
    return (z && liveName(z.nameAr, z.nameEn, this.lang())) || code;
  });

  /** Seconds since the shown answer arrived. */
  readonly updatedAgo = computed(() => Math.max(0, Math.floor((this.now() - this.loadedAt()) / 1000)));

  private loadSub: Subscription | null = null;
  private tableSub: Subscription | null = null;
  private mapSub: Subscription | null = null;
  private zonesSub: Subscription | null = null;
  private detailSub: Subscription | null = null;
  private tripSub: Subscription | null = null;
  private started = false;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    const refresh = setInterval(() => this.autoRefresh(), RIDE_LIVE_RULES.refreshMs);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
      clearTimeout(this.searchTimer);
      clearTimeout(this.zoneSearchTimer);
      clearTimeout(this.viewTimer);
    });

    // TAS-3861: a captain chosen on the map who isn't on the table's page: read their full row
    // (car, zone, trip), again on each refresh while they stay chosen.
    effect(() => {
      const id = this.selectedId();
      const onPage = !!id && this.rows().some((d) => d.driverId === id);
      untracked(() => this.loadDetail(onPage ? null : id));
    });

    // A busy captain's trip (rider, fare, stage), read once per trip. Without RideTrips.View the
    // panel keeps the trip number and the "Open trip" button.
    effect(() => {
      const d = this.selected();
      const tripId = d?.availability === 'busy' ? d.currentTripId : null;
      untracked(() => this.loadTrip(tripId));
    });
  }

  ngOnInit(): void {
    this.start();
  }

  /** The blocker's "Try again": asks the service status again when that is what failed. */
  retry(): void {
    if (this.started) this.load();
    else this.start();
  }

  private start(): void {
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
          this.watchQuery();
        },
        error: (err) => this.status.set(this.blocker(err)),
      });
  }

  private watchQuery(): void {
    if (this.started) return;
    this.started = true;
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = readLiveState(p);
      this.filter.set(s.status);
      this.zone.set(s.zone);
      this.listPage.set(1);
      this.load(this.status() === 'ready');
    });
  }

  /**
   * Everything on screen: the counts with the table's current page (one drivers/live request), the
   * map's cars and the zones' page. A failed background refresh keeps the last answer.
   */
  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadMap();
    this.loadZones();
    const pageNumber = this.listPage();
    this.tableLoading.set(true);
    this.tableSub?.unsubscribe();
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .live({ status: this.filter(), zone: this.zone(), search: this.search(), pageNumber, pageSize: LIST_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.stale.set(false);
          this.data.set(page);
          this.history.update((h) => [...h, page.summary.total].slice(-TREND_POINTS));
          this.loadedAt.set(Date.now());
          this.now.set(Date.now());
          this.status.set('ready');
          // Another table page asked for meanwhile brings its own rows.
          if (this.listPage() !== pageNumber) return;
          this.tableLoading.set(false);
          this.table.set(page);
          // A page emptied since (fewer captains now) steps back.
          if (!page.items.length && pageNumber > 1 && page.totalCount > 0) this.goListPage(Math.min(pageNumber - 1, page.totalPages));
        },
        error: (err) => {
          this.refreshing.set(false);
          this.tableLoading.set(false);
          const e = parseRideLiveError(err);
          if (e.target === 'filter') {
            // A zone switched off since the link was made, or a hand-typed value: show everyone.
            this.toastr.warning(this.translate.instant(e.messageKey));
            if (this.filter() !== 'all' || this.zone()) {
              this.router.navigate([], { relativeTo: this.route, queryParams: { status: null, zone: null }, queryParamsHandling: 'merge' });
              return;
            }
          }
          // A failed background refresh keeps the map on screen.
          if (this.data() && e.target !== 'forbidden' && e.target !== 'unavailable') {
            this.stale.set(true);
            this.status.set('ready');
            return;
          }
          this.status.set(this.blocker(err));
        },
      });
  }

  /**
   * Another page of the table from the relay (pageNumber / pageSize = 10, the same filters). A
   * failed page keeps the rows shown; a page emptied since (fewer captains now) steps back.
   */
  private loadTable(): void {
    const pageNumber = this.listPage();
    this.tableLoading.set(true);
    this.tableSub?.unsubscribe();
    this.tableSub = this.api
      .live({ status: this.filter(), zone: this.zone(), search: this.search(), pageNumber, pageSize: LIST_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.tableLoading.set(false);
          if (!page.items.length && pageNumber > 1 && page.totalCount > 0) {
            this.goListPage(Math.min(pageNumber - 1, page.totalPages));
            return;
          }
          this.table.set(page);
        },
        error: () => this.tableLoading.set(false),
      });
  }

  /**
   * TAS-3861: the map's cars from drivers/live/map, one request at a time (a newer one cancels the
   * older). For the part on screen once the map has framed these filters, else the whole filter.
   * A failed request keeps the cars shown (the counts' request reports the error); a missing
   * endpoint switches to drivers/live's 200, as before.
   */
  private loadMap(): void {
    const key = this.queryKey();
    const bounds = this.view?.key === key ? this.view.bounds : null;
    const filters = { status: this.filter(), zone: this.zone(), search: this.search() };
    const legacy = this.legacyMap;
    const request = legacy
      ? this.api.live({ ...filters, pageNumber: 1, pageSize: RIDE_LIVE_RULES.pageSize }).pipe(map(mapAnswerFromLivePage))
      : this.api.map({ ...filters, bounds });
    this.mapSub?.unsubscribe();
    this.mapSub = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (answer: RideLiveMapAnswer) => {
        this.points.set(answer.points);
        this.truncated.set(answer.isTruncated);
        this.bounded.set(!legacy && !!bounds);
        this.pointsKey.set(key);
      },
      error: (err) => {
        if (!legacy && isMissingEndpoint(err)) {
          this.legacyMap = true;
          this.loadMap();
        }
      },
    });
  }

  /**
   * TAS-3861: the map stopped moving or zooming. After a short pause (the last stop wins), asks
   * for that part's cars, unless it is the part already asked for or the filters changed since.
   */
  onView(bounds: RideLiveBounds | null): void {
    clearTimeout(this.viewTimer);
    const key = this.pointsKey();
    this.viewTimer = setTimeout(() => {
      if (key !== this.queryKey()) return;
      const current = this.view?.key === key ? this.view.bounds : null;
      if (this.view?.key === key && sameBounds(current, bounds)) return;
      this.view = { key, bounds };
      if (!this.legacyMap) this.loadMap();
    }, RIDE_LIVE_RULES.boundsDelayMs);
  }

  /**
   * TAS-3861: a page of zones from drivers/live/zones. A failed page keeps the last one shown; a
   * missing endpoint switches to the summary's zones (paged here), as before.
   */
  private loadZones(): void {
    if (this.zonesLegacy()) return;
    const q = { pageNumber: this.zonePage(), pageSize: RIDE_LIVE_RULES.zonesPageSize, search: this.zoneSearch() };
    this.zonesLoading.set(true);
    this.zonesSub?.unsubscribe();
    this.zonesSub = this.api
      .zones(q)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.zonesLoading.set(false);
          this.zonesAnswer.set(page);
          if (!page.items.length && q.pageNumber > 1 && page.totalCount > 0) this.goZonePage(Math.min(q.pageNumber - 1, page.totalPages));
        },
        error: (err) => {
          this.zonesLoading.set(false);
          if (isMissingEndpoint(err)) this.zonesLegacy.set(true);
        },
      });
  }

  goZonePage(n: number): void {
    const page = Math.min(Math.max(1, n), this.zones().totalPages);
    if (page === this.zonePage() && this.zones().pageNumber === page) return;
    this.zonePage.set(page);
    this.loadZones();
  }

  /** Zone name or code; sent after a short pause. */
  onZoneSearch(value: string): void {
    this.zoneSearchText.set(value.slice(0, RIDE_LIVE_RULES.searchMax));
    clearTimeout(this.zoneSearchTimer);
    this.zoneSearchTimer = setTimeout(() => {
      const term = this.zoneSearchText().trim();
      if (term === this.zoneSearch()) return;
      this.zoneSearch.set(term);
      this.zonePage.set(1);
      this.loadZones();
    }, SEARCH_DELAY_MS);
  }

  /**
   * TAS-3861: the full row of a captain chosen on the map (a map point has only the name, status and
   * place). drivers/live has no id filter, so it is searched by the captain's name and matched by
   * id. Until it answers the panel shows what the point says; if it fails, says so.
   */
  private loadDetail(id: string | null): void {
    if (!id) {
      this.detailSub?.unsubscribe();
      if (this.detail()) this.detail.set(null);
      return;
    }
    const known = this.detail()?.id === id ? this.detail()!.driver : null;
    const p = this.points().find((x) => x.driverId === id);
    const name = (p?.nameAr ?? p?.nameEn ?? known?.nameAr ?? known?.nameEn ?? '').trim().slice(0, RIDE_LIVE_RULES.searchMax).trim();
    this.detailSub?.unsubscribe();
    if (!name) {
      this.detail.set({ id, state: known ? 'ready' : 'failed', driver: known });
      return;
    }
    if (!known) this.detail.set({ id, state: 'loading', driver: null });
    this.detailSub = this.api
      .live({ status: 'all', zone: null, search: name, pageNumber: 1, pageSize: DETAIL_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          const d = page.items.find((x) => x.driverId === id) ?? null;
          this.detail.set({ id, state: d ? 'ready' : 'failed', driver: d });
        },
        // A failed refresh keeps the row already shown.
        error: () => this.detail.set({ id, state: known ? 'ready' : 'failed', driver: known }),
      });
  }

  /** A card filters by its status; pressing the chosen card again shows everyone. */
  setFilter(f: RideLiveFilter): void {
    const next = f === this.filter() ? 'all' : f;
    if (next === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: next === 'all' ? null : next }, queryParamsHandling: 'merge' });
  }

  setZone(code: string | null): void {
    if (code === this.zone()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { zone: code }, queryParamsHandling: 'merge' });
  }

  select(id: string | null): void {
    this.selectedId.set(id === this.selectedId() ? null : id);
  }

  /** A table row: chooses the captain and brings the map into view (it moves to the car). */
  showOnMap(id: string): void {
    this.selectedId.set(id);
    const box = this.mapBox()?.nativeElement;
    if (!box || typeof box.scrollIntoView !== 'function') return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }

  /** Another page of the table: asks the relay for that page only (the map stays). */
  goListPage(n: number): void {
    const page = Math.min(Math.max(1, n), this.listPages());
    if (page === this.listPage() && this.table()?.pageNumber === page) return;
    this.listPage.set(page);
    this.loadTable();
  }

  /** Name or plate; sent after a short pause, and filters the map too. */
  onSearch(value: string): void {
    this.searchText.set(value.slice(0, RIDE_LIVE_RULES.searchMax));
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      const term = this.searchText().trim();
      if (term === this.search()) return;
      this.search.set(term);
      this.listPage.set(1);
      this.load(true);
    }, SEARCH_DELAY_MS);
  }

  openTrip(tripId: string): void {
    this.router.navigate(['../trips', tripId], { relativeTo: this.route });
  }

  openCaptain(driverId: string): void {
    this.router.navigate(['../captains', driverId], { relativeTo: this.route });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  lang(): string {
    return this.translate.currentLang === 'en' ? 'en' : 'ar';
  }

  name(d: Pick<RideLiveDriver, 'nameAr' | 'nameEn'>): string {
    return liveDriverName(d, this.lang()) ?? this.translate.instant('d3.ride.liveMap.unnamed');
  }

  car(d: RideLiveDriver): string {
    const model = [d.vehicleMake, d.vehicleModel].filter(Boolean).join(' ');
    return [model, d.vehicleColor].filter(Boolean).join(' · ') || '—';
  }

  category(d: RideLiveDriver): string {
    return liveName(d.categoryNameAr, d.categoryNameEn, this.lang()) ?? this.translate.instant('d3.ride.liveMap.panel.noCategory');
  }

  zoneOf(d: RideLiveDriver): string {
    const z = liveName(d.zoneNameAr, d.zoneNameEn, this.lang());
    if (z) return z;
    return this.translate.instant(d.latitude === null ? 'd3.ride.liveMap.panel.noLocation' : 'd3.ride.liveMap.zone.none');
  }

  zoneName(z: { nameAr: string | null; nameEn: string | null; code: string }): string {
    return liveName(z.nameAr, z.nameEn, this.lang()) ?? z.code;
  }

  /** "Last heard" now: the relay's seconds plus the time since its answer. */
  heard(d: RideLiveDriver): string {
    if (d.heardSecondsAgo === null) return this.translate.instant('d3.ride.liveMap.panel.neverHeard');
    return this.ago(d.heardSecondsAgo + this.updatedAgo());
  }

  ago(seconds: number): string {
    const a = agoKey(seconds);
    return this.translate.instant(`d3.ride.liveMap.ago.${a.key}`, { n: a.n });
  }

  speed(d: RideLiveDriver): string {
    return d.speedKmh === null ? '—' : this.translate.instant('d3.ride.liveMap.panel.kmh', { n: Math.round(d.speedKmh) });
  }

  tripStatus(t: RideTripDetail): string {
    return rideTripStatusLabel(this.translate, t.trip.statusKey, t.trip.statusText);
  }

  fare(halalas: number | null): string | null {
    return halalas === null ? null : (halalas / 100).toFixed(2);
  }

  plate(d: RideLiveDriver): PlateParts | null {
    return plateParts(d.plateNumber);
  }

  /** Minutes to the drop-off, rounded up; null when the trip doesn't say. */
  etaMinutes(t: RideTripDetail): number | null {
    const s = t.trip.etaSeconds;
    return s === null || !Number.isFinite(s) || s < 0 ? null : Math.max(1, Math.ceil(s / 60));
  }

  /** The trip's short reference, the way the trips list shows a trip. */
  tripRef(id: string): string {
    return shortRef(id);
  }

  private loadTrip(tripId: string | null): void {
    if (!tripId || !this.trips) {
      this.tripSub?.unsubscribe();
      this.trip.set(null);
      return;
    }
    const current = this.trip();
    if (current?.tripId === tripId && current.state !== 'failed') return;
    this.tripSub?.unsubscribe();
    this.trip.set({ tripId, state: 'loading', detail: null });
    this.tripSub = this.trips
      .get(tripId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => this.trip.set({ tripId, state: 'ready', detail }),
        error: () => this.trip.set({ tripId, state: 'failed', detail: null }),
      });
  }

  private blocker(err: unknown): PageStatus {
    const e = parseRideLiveError(err);
    return e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error';
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }
}
