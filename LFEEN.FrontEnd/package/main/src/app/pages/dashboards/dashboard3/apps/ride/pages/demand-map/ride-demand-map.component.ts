import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import {
  RIDE_DEMAND_DEFAULT_MINUTES, RIDE_DEMAND_MINUTES, RIDE_DEMAND_REFRESH_MS, RideDemandCell, RideDemandMap, RideDemandMinutes,
} from '../../interfaces/ride-demand-map.model';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import { RideDemandMapApi } from '../../services/ride-demand-map.service';
import { fmtNumber } from '../../utils/ride-admin-screens-format';
import { parseRideDemandError } from '../../utils/ride-demand-map-errors';
import { demandCellKey, driversUnavailable, pressureCells, readDemandState } from '../../utils/ride-demand-map-normalize';
import { DEMAND_COLORS, RideDemandMapCanvasComponent } from './ride-demand-map-canvas.component';

type Status = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';

/** Rows the table shows before "show all". */
const TABLE_ROWS = 10;

/**
 * TAS-4211 «خريطة الطلب»: where riders are waiting for more captains than are around, read from the
 * relay api/admin/ride/demand-map (Ride's answer passed through, TAS-4204). Read only.
 * - The summary is Ride's own `summary`; no number on the page is added up or rounded here.
 * - The map draws the squares that need attention (high / medium) at their real size; "show every
 *   square" adds the normal ones (captains with few riders, or captains and no requests).
 * - The table lists the same squares, most pressing first; a row and its square select each other.
 * - Zone, category and window live in the URL (?zone=&category=&minutes=). A filter Ride refuses (400)
 *   sends the page back to every zone, every category and 15 minutes, with a message.
 * - Reloads every minute while the tab is visible (Ride recomputes once a minute); a failed refresh
 *   keeps the last answer and says so.
 */
@Component({
  selector: 'app-ride-demand-map',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, MatMenuModule, RideDemandMapCanvasComponent],
  templateUrl: './ride-demand-map.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-demand-map.component.scss'],
})
export class RideDemandMapComponent implements OnInit {
  private api = inject(RideDemandMapApi);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly windows = RIDE_DEMAND_MINUTES;
  readonly colors = DEMAND_COLORS;

  readonly status = signal<Status>('loading');
  readonly data = signal<RideDemandMap | null>(null);
  readonly zone = signal<string | null>(null);
  readonly category = signal<string | null>(null);
  readonly minutes = signal<RideDemandMinutes>(RIDE_DEMAND_DEFAULT_MINUTES);
  readonly zones = signal<RidePricingOption[]>([]);
  readonly categories = signal<RidePricingOption[]>([]);
  readonly selectedKey = signal<string | null>(null);
  readonly showAllSquares = signal(false);
  readonly showAllRows = signal(false);
  readonly refreshing = signal(false);
  /** The last refresh failed: the page keeps the answer it had. */
  readonly stale = signal(false);
  /** Ride refused the filters (400): the page went back to the defaults. */
  readonly filterReset = signal(false);

  private loadSub?: Subscription;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastLoadAt = 0;

  readonly unavailableDrivers = computed(() => { const d = this.data(); return !!d && driversUnavailable(d); });
  /** The squares that need attention, most pressing first (the table, and the map by default). */
  readonly pressure = computed(() => pressureCells(this.data()?.cells ?? []));
  readonly mapCells = computed(() => (this.showAllSquares() ? this.data()?.cells ?? [] : this.pressure()));
  readonly rows = computed(() => (this.showAllRows() ? this.pressure() : this.pressure().slice(0, TABLE_ROWS)));
  readonly moreRows = computed(() => this.pressure().length > TABLE_ROWS);
  readonly frameKey = computed(() => `${this.zone() ?? ''}|${this.category() ?? ''}|${this.minutes()}`);
  readonly hasFilters = computed(() => !!this.zone() || !!this.category() || this.minutes() !== RIDE_DEMAND_DEFAULT_MINUTES);

  readonly kpis = computed(() => {
    const s = this.data()?.summary;
    if (!s) return [];
    return [
      { key: 'requests', icon: 'list', n: s.requests as number | null },
      { key: 'riders', icon: 'users', n: s.riders as number | null },
      { key: 'noCaptain', icon: 'alert-triangle', n: s.noCaptain as number | null },
      { key: 'onlineDrivers', icon: 'car', n: s.onlineDrivers },
    ];
  });

  ngOnInit(): void {
    const st = readDemandState(this.route.snapshot.queryParams);
    this.zone.set(st.zone);
    this.category.set(st.category);
    this.minutes.set(st.minutes);
    this.load();
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
    this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((c) => this.categories.set(c));
    this.startTimer();
  }

  // ── Loading ────────────────────────────────────────────────────────────────

  /** A first load or a filter change (`manual` = the refresh button: the page stays as it is meanwhile). */
  load(manual = false): void {
    this.loadSub?.unsubscribe();
    if (manual || this.data()) this.refreshing.set(true);
    else this.status.set('loading');
    this.lastLoadAt = Date.now();
    this.loadSub = this.api
      .load({ zone: this.zone(), category: this.category(), minutes: this.minutes() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
          this.stale.set(false);
          this.refreshing.set(false);
          if (this.selectedKey() && !d.cells.some((c) => demandCellKey(c) === this.selectedKey())) this.selectedKey.set(null);
        },
        error: (err) => {
          this.refreshing.set(false);
          const e = parseRideDemandError(err);
          if (e.target === 'filter' && this.hasFilters()) {
            this.filterReset.set(true);
            this.applyFilters(null, null, RIDE_DEMAND_DEFAULT_MINUTES);
            return;
          }
          if (e.target === 'unavailable' || e.target === 'forbidden') {
            this.data.set(null);
            this.status.set(e.target);
            return;
          }
          // A refresh that fails keeps the last answer on screen.
          if (this.data()) this.stale.set(true);
          else this.status.set('error');
        },
      });
  }

  retry(): void {
    this.load();
  }

  /** Every minute while the tab is visible; back on the tab after a minute or more, at once. */
  private startTimer(): void {
    if (typeof document === 'undefined') return;
    const tick = () => {
      if (document.visibilityState !== 'visible' || this.status() === 'forbidden') return;
      if (Date.now() - this.lastLoadAt >= RIDE_DEMAND_REFRESH_MS - 500) this.load();
    };
    this.timer = setInterval(tick, RIDE_DEMAND_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    this.destroyRef.onDestroy(() => {
      if (this.timer) clearInterval(this.timer);
      document.removeEventListener('visibilitychange', onVisible);
      this.loadSub?.unsubscribe();
    });
  }

  // ── Filters ────────────────────────────────────────────────────────────────

  setZone(code: string | null): void {
    this.filterReset.set(false);
    this.applyFilters(code, this.category(), this.minutes());
  }

  setCategory(key: string | null): void {
    this.filterReset.set(false);
    this.applyFilters(this.zone(), key, this.minutes());
  }

  setMinutes(m: number): void {
    if (!(RIDE_DEMAND_MINUTES as readonly number[]).includes(m) || m === this.minutes()) return;
    this.filterReset.set(false);
    this.applyFilters(this.zone(), this.category(), m as RideDemandMinutes);
  }

  private applyFilters(zone: string | null, category: string | null, minutes: RideDemandMinutes): void {
    this.zone.set(zone);
    this.category.set(category);
    this.minutes.set(minutes);
    this.selectedKey.set(null);
    this.showAllRows.set(false);
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { zone, category, minutes: minutes === RIDE_DEMAND_DEFAULT_MINUTES ? null : minutes },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    this.load();
  }

  // ── Map and table ──────────────────────────────────────────────────────────

  pick(key: string): void {
    const next = this.selectedKey() === key ? null : key;
    this.selectedKey.set(next);
    // A square picked on the map whose row is past the first rows: open the whole table.
    if (next && !this.showAllRows() && this.pressure().findIndex((c) => demandCellKey(c) === next) >= TABLE_ROWS) this.showAllRows.set(true);
  }

  key(c: RideDemandCell): string {
    return demandCellKey(c);
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  count(n: number): string {
    return fmtNumber(this.lang(), n);
  }

  coords(c: RideDemandCell): string {
    return `${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}`;
  }

  /** «آخر تحديث 18:42» from Ride's generatedAtUtc (the page's own clock when Ride leaves it out). */
  updatedAt(): string {
    const iso = this.data()?.generatedAtUtc;
    const t = iso ? new Date(iso) : new Date(this.lastLoadAt || Date.now());
    if (Number.isNaN(t.getTime())) return '';
    return new Intl.DateTimeFormat(this.lang() === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn', { hour: '2-digit', minute: '2-digit' }).format(t);
  }

  zoneName(code: string | null): string {
    if (!code) return this.translate.instant('d3.ride.demandMap.filters.allZones');
    return this.optionName(this.zones(), code);
  }

  categoryName(key: string | null): string {
    if (!key) return this.translate.instant('d3.ride.demandMap.filters.allCategories');
    return this.optionName(this.categories(), key);
  }

  private optionName(list: RidePricingOption[], code: string): string {
    const o = list.find((x) => x.code === code);
    if (!o) return code;
    return (this.lang() === 'en' ? o.nameEn ?? o.nameAr : o.nameAr ?? o.nameEn) ?? code;
  }
}
