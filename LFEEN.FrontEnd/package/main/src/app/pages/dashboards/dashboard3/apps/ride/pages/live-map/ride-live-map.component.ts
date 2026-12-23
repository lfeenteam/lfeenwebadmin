import { Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import {
  RIDE_LIVE_FILTERS, RIDE_LIVE_NO_ZONE, RIDE_LIVE_RULES, RideLiveDriver, RideLiveFilter, RideLivePage, RideLiveSummary,
} from '../../interfaces/ride-live-drivers.model';
import { RideTripDetail } from '../../interfaces/ride-trips.model';
import { RIDE_LIVE_LOCAL_DATA, RideLiveDriversApi } from '../../services/ride-live-drivers.service';
import { RideTripsApi } from '../../services/ride-trips.service';
import { parseRideLiveError } from '../../utils/ride-live-drivers-errors';
import { liveDriverName, liveName } from '../../utils/ride-live-drivers-normalize';
import { shortRef } from '../../utils/ride-safety-normalize';
import { rideTripStatusLabel } from '../trips/ride-trips-format';
import { LiveMapPin, RideLiveMapCanvasComponent } from './ride-live-map-canvas.component';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** Names show above every car up to this many captains on the map; beyond, only the chosen one's. */
const NAMES_UP_TO = 25;
/** Rows per page of the captains table. */
const LIST_SIZE = 10;
/** Zones listed in the side panel before "Show all". */
const ZONES_SHOWN = 5;
/** The pause after typing before the search is sent. */
const SEARCH_DELAY_MS = 400;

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

interface TripState {
  tripId: string;
  state: 'loading' | 'ready' | 'failed';
  detail: RideTripDetail | null;
}

/**
 * TAS-3542: Lfeen Ride's live operations map (sidebar key ride-live-drivers, route
 * /d3/ride/operations-map). Read only. Four counts (working, online, on a trip, not heard from
 * for 30 s) that also filter the map; Google Maps with every working captain; a side panel with
 * the chosen captain (and their trip when busy) or, with nobody chosen, the zones. Reloads every
 * 15 s while visible; a failed reload keeps the last answer on screen.
 */
@Component({
  selector: 'app-ride-live-map',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, MatMenuModule, RideLiveMapCanvasComponent, RideRiyalComponent],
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

  readonly summary = computed<RideLiveSummary>(() => this.data()?.summary
    ?? { total: 0, online: 0, busy: 0, stale: 0, noLocation: 0, outsideZones: 0, zones: [] });
  readonly items = computed(() => this.data()?.items ?? []);
  /**
   * Every captain of the filter the map's answer holds (up to 200), plus the chosen captain when the
   * table's page brought one past those 200, so a row always has its car on the map.
   */
  readonly pins = computed<LiveMapPin[]>(() => {
    const list = this.items();
    const chosen = this.selected();
    const all = chosen && !list.some((d) => d.driverId === chosen.driverId) ? [...list, chosen] : list;
    return all
      .filter((d) => d.latitude !== null && d.longitude !== null)
      .map((d) => ({
        id: d.driverId,
        lat: d.latitude!,
        lng: d.longitude!,
        name: this.name(d),
        tone: d.isStale ? 'stale' : d.availability,
        heading: d.headingDegrees,
      }));
  });
  readonly showNames = computed(() => this.pins().length <= NAMES_UP_TO);
  readonly frameKey = computed(() => `${this.filter()}|${this.zone() ?? ''}|${this.search()}`);
  /** Captains in this answer the map can't show. */
  readonly withoutLocation = computed(() => this.items().filter((d) => d.latitude === null || d.longitude === null).length);
  /** The chosen captain, from the map's answer or the table's page (a captain past the map's 200). */
  readonly selected = computed(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.items().find((d) => d.driverId === id) ?? this.rows().find((d) => d.driverId === id) ?? null;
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

  // ── Zones in the side panel: the busiest first, 5 until "Show all" ──────────
  readonly zonesShown = ZONES_SHOWN;
  readonly allZones = signal(false);
  readonly visibleZones = computed(() => {
    const sorted = [...this.summary().zones].sort((a, b) => b.online + b.busy - (a.online + a.busy) || a.code.localeCompare(b.code));
    return this.allZones() ? sorted : sorted.slice(0, ZONES_SHOWN);
  });

  private readonly mapBox = viewChild<ElementRef<HTMLElement>>('mapBox');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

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
    const z = this.summary().zones.find((x) => x.code === code);
    return (z && liveName(z.nameAr, z.nameEn, this.lang())) || code;
  });

  /** Seconds since the shown answer arrived. */
  readonly updatedAgo = computed(() => Math.max(0, Math.floor((this.now() - this.loadedAt()) / 1000)));

  private loadSub: Subscription | null = null;
  private tableSub: Subscription | null = null;
  private tripSub: Subscription | null = null;
  private started = false;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 1000);
    const refresh = setInterval(() => this.autoRefresh(), RIDE_LIVE_RULES.refreshMs);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearInterval(refresh);
      clearTimeout(this.searchTimer);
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

  /** The map's answer (the counts and up to 200 captains to draw) and the table's current page. */
  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadTable();
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .live({ status: this.filter(), zone: this.zone(), search: this.search(), pageNumber: 1, pageSize: RIDE_LIVE_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.stale.set(false);
          this.data.set(page);
          this.loadedAt.set(Date.now());
          this.now.set(Date.now());
          this.status.set('ready');
        },
        error: (err) => {
          this.refreshing.set(false);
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
   * One page of the table from the relay (pageNumber / pageSize = 10, the map's filters). A failed
   * page keeps the rows shown (the map's request reports the error); a page emptied since (fewer
   * captains now) steps back.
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

  name(d: RideLiveDriver): string {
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
