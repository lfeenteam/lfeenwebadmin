import { Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { RIDE_SIM_MAX_STOPS, RideFareSimulation, RideFareSimulationInput, RideLatLng } from '../../interfaces/ride-admin-screens.model';
import { RideSimPointKind, RideSimPointMapComponent } from './ride-sim-point-map.component';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import { RideFareSimulationApi } from '../../services/ride-fare-simulation.service';
import { parseLatLng, rideErrorCode } from '../../utils/ride-admin-screens-normalize';
import { fmtNumber } from '../../utils/ride-admin-screens-format';

type Status = 'idle' | 'calculating' | 'ready' | 'error';

/** Why a simulation gave no price, in the words the page shows (the API's error codes). */
export type RideSimulationFailure = 'zone' | 'fare' | 'category' | 'invalid' | 'stopsOff' | 'tooManyStops' | 'empty' | 'failed';

const FAILURES: Record<string, RideSimulationFailure> = {
  ZONE_NOT_COVERED: 'zone',
  FARE_NOT_AVAILABLE: 'fare',
  CATEGORY_NOT_AVAILABLE: 'category',
  VALIDATION_ERROR: 'invalid',
  // TAS-3994: the rider quote's own refusals (seen on test in TAS-4180).
  RIDE_STOPS_NOT_AVAILABLE: 'stopsOff',
  RIDE_TOO_MANY_STOPS: 'tooManyStops',
};

/** Used only when the categories list can't be read (it needs RideZones.View). */
const FALLBACK_CATEGORY: RidePricingOption = { code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' };

/** A ready trip inside Riyadh (Olaya → Al Malqa), so the page can be tried without a map. */
export const RIDE_SIM_SAMPLE = { pickup: '24.6907, 46.6852', dropoff: '24.8106, 46.6106' } as const;

/** `stops`: the typed stops in trip order (TAS-3994); an empty list = a trip with no stops, as before. */
interface SimForm { pickup: string; dropoff: string; categoryKey: string; stops: string[] }

const stopKind = (i: number) => `stop${i + 1}` as RideSimPointKind;
const stopIndex = (k: RideSimPointKind) => (k.startsWith('stop') ? Number(k.slice(4)) - 1 : -1);

/**
 * TAS-3674 / TAS-3728 (A-019) «محاكاة سعر رحلة»: one trip priced by the rules in force now, read from
 * api/admin/ride/pricing-rules/simulate: the fare (pricing rule, TAS-3460), the commission, VAT and the
 * captain's net (commission rule, TAS-3683), and the cancellation / waiting fee rule (TAS-3685). The zone
 * comes from the pickup point. Nothing is saved: no fare quote, no trip. No price is ever made up: an
 * answer with no fare, or an error, shows why instead.
 */
@Component({
  selector: 'app-ride-price-simulation',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, MatMenuModule, RideSimPointMapComponent, RideRiyalComponent],
  templateUrl: './ride-price-simulation.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-price-simulation.component.scss'],
})
export class RidePriceSimulationComponent implements OnInit {
  private api = inject(RideFareSimulationApi);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  /** The check that finishes a smooth scroll a late layout change stopped (BUG-5250 re-test). */
  private revealTimer?: ReturnType<typeof setTimeout>;
  private revealOff?: () => void;

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly maxStops = RIDE_SIM_MAX_STOPS;
  readonly zones = signal<RidePricingOption[]>([]);
  readonly categories = signal<RidePricingOption[]>([FALLBACK_CATEGORY]);

  readonly form = signal<SimForm>({ pickup: '', dropoff: '', categoryKey: FALLBACK_CATEGORY.code, stops: [] });
  readonly touched = signal(false);
  /** The point a click on the map sets. */
  readonly picking = signal<RideSimPointKind>('pickup');
  readonly status = signal<Status>('idle');
  readonly failure = signal<RideSimulationFailure | null>(null);
  readonly result = signal<RideFareSimulation | null>(null);
  /** The form the shown result was priced for (the form may have changed since). */
  readonly pricedFor = signal<SimForm | null>(null);

  private sub?: Subscription;

  readonly points = computed(() => ({
    pickup: parseLatLng(this.form().pickup),
    dropoff: parseLatLng(this.form().dropoff),
    stops: this.form().stops.map((s) => parseLatLng(s)),
  }));
  /** A stop row left empty counts as invalid: it is removed, never silently dropped from the price. */
  readonly invalid = computed(() => ({
    pickup: !this.points().pickup,
    dropoff: !this.points().dropoff,
    stops: this.points().stops.map((p) => !p),
  }));
  /** The map's point picker: pickup, the stops in order, then the drop-off. */
  readonly pointKinds = computed<RideSimPointKind[]>(() => ['pickup', ...this.form().stops.map((_, i) => stopKind(i)), 'dropoff']);
  /** Another stop only after the last one is filled, and never past the API's 3. */
  readonly canAddStop = computed(() => {
    const s = this.points().stops;
    return s.length < RIDE_SIM_MAX_STOPS && (s.length === 0 || !!s[s.length - 1]);
  });
  /** The stops the shown result was priced through. */
  readonly pricedStops = computed(() => this.pricedFor()?.stops.length ?? 0);
  readonly stale = computed(() => {
    const p = this.pricedFor();
    return !!p && JSON.stringify(p) !== JSON.stringify(this.form());
  });

  /** The fare's lines; the minimum fare, when it applied, replaced their sum. */
  readonly fareRows = computed(() => {
    const r = this.result();
    if (!r) return [];
    return [
      { key: 'baseFare', value: r.baseFareHalalas },
      { key: 'distance', value: r.distanceHalalas },
      { key: 'time', value: r.timeHalalas },
    ];
  });

  readonly splitRows = computed(() => {
    const r = this.result();
    if (!r) return [];
    return [
      { key: 'fareExcludingVat', value: r.fareExcludingVatHalalas },
      { key: 'vat', value: r.vatHalalas },
      { key: 'commission', value: r.commissionHalalas },
      { key: 'driverNet', value: r.driverNetHalalas },
    ];
  });

  ngOnInit(): void {
    this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((list) => {
      const active = list.filter((c) => c.isActive !== false);
      if (!active.length) return;
      this.categories.set(active);
      if (!active.some((c) => c.code === this.form().categoryKey)) this.patch({ categoryKey: active[0].code });
    });
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
    this.destroyRef.onDestroy(() => this.stopReveal());
  }

  patch(part: Partial<SimForm>): void {
    this.form.update((f) => ({ ...f, ...part }));
  }

  useSample(): void {
    this.patch({ ...RIDE_SIM_SAMPLE });
  }

  /** The category menu as wide as its field (a menu panel is 280px at most by default). */
  fitMenu(trigger: HTMLElement): void {
    requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>('.mat-mdc-menu-panel.rps-cat-panel');
      if (!panel) return;
      panel.style.maxWidth = 'none';
      panel.style.width = `${trigger.getBoundingClientRect().width}px`;
    });
  }

  /** A point clicked or dragged on the map fills its field; after the pickup, the next click is the drop-off. */
  onPicked(e: { kind: RideSimPointKind; point: RideLatLng }): void {
    const text = `${e.point.lat}, ${e.point.lng}`;
    const i = stopIndex(e.kind);
    if (i >= 0) {
      if (i < this.form().stops.length) this.setStop(i, text);
      if (!this.points().dropoff) this.picking.set('dropoff');
      return;
    }
    this.patch(e.kind === 'pickup' ? { pickup: text } : { dropoff: text });
    if (e.kind === 'pickup' && !this.points().dropoff) this.picking.set('dropoff');
  }

  // ── TAS-3994: stops ────────────────────────────────────────────────────────

  /** A new empty stop row at the end; the next click on the map fills it. */
  addStop(): void {
    if (!this.canAddStop()) return;
    const stops = [...this.form().stops, ''];
    this.patch({ stops });
    this.picking.set(stopKind(stops.length - 1));
  }

  setStop(i: number, text: string): void {
    this.patch({ stops: this.form().stops.map((s, j) => (j === i ? text : s)) });
  }

  /** The stops after it move up one number, so stop1… stopN never has a gap. */
  removeStop(i: number): void {
    const stops = this.form().stops.filter((_, j) => j !== i);
    this.patch({ stops });
    if (stopIndex(this.picking()) >= stops.length) this.picking.set(stops.length ? stopKind(stops.length - 1) : 'pickup');
  }

  calculate(): void {
    this.touched.set(true);
    const { pickup, dropoff, stops } = this.points();
    if (!pickup || !dropoff || stops.some((s) => !s) || this.status() === 'calculating') return;
    const form = { ...this.form(), stops: [...this.form().stops] };
    const input: RideFareSimulationInput = { pickup, dropoff, categoryKey: form.categoryKey };
    // Only when there are stops: without them the request is exactly the one before TAS-3994.
    if (stops.length) input.stops = stops as RideLatLng[];
    this.status.set('calculating');
    this.failure.set(null);
    this.sub?.unsubscribe();
    this.sub = this.api.simulate(input).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => {
        if (!r) return this.fail('empty');
        this.result.set(r);
        this.pricedFor.set(form);
        this.status.set('ready');
        this.revealResult();
      },
      error: (err) => this.fail(FAILURES[rideErrorCode(err) ?? ''] ?? 'failed'),
    });
  }

  private fail(kind: RideSimulationFailure): void {
    this.result.set(null);
    this.pricedFor.set(null);
    this.failure.set(kind);
    this.status.set('error');
    this.revealResult();
  }

  /**
   * BUG-5250: at 1280px and below the two columns stack, so the result (or the refusal) lands under the
   * form and the map, out of sight. Bring it into view, only when too little of it shows; side by side it
   * is already in view and the page doesn't move.
   *
   * Re-test: a bare setTimeout raced the coalesced change detection (eventCoalescing renders on the next
   * animation frame), so it sometimes measured before the route card above the result was drawn (+85px)
   * and the smooth scroll stopped midway. So: scroll after the render itself (afterNextRender), and once
   * the smooth scroll should have ended, finish it at once if a late change still left the result low,
   * unless the admin scrolled on their own meanwhile.
   */
  private revealResult(): void {
    this.stopReveal();
    afterNextRender(() => this.scrollToResult(true), { injector: this.injector });
  }

  private scrollToResult(first: boolean): void {
    const box = this.host.nativeElement.querySelector<HTMLElement>('.rps-result');
    if (!box || typeof box.scrollIntoView !== 'function') return;
    if (box.getBoundingClientRect().top + 120 <= window.innerHeight) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const smooth = first && !reduce;
    box.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
    if (!smooth) return;

    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    const cancel = () => this.stopReveal();
    events.forEach((e) => window.addEventListener(e, cancel, { passive: true }));
    this.revealOff = () => events.forEach((e) => window.removeEventListener(e, cancel));
    this.revealTimer = setTimeout(() => {
      this.stopReveal();
      this.scrollToResult(false);
    }, 900);
  }

  private stopReveal(): void {
    clearTimeout(this.revealTimer);
    this.revealTimer = undefined;
    this.revealOff?.();
    this.revealOff = undefined;
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  /** Halalas as riyals, 2 decimals. */
  money(halalas: number): string {
    return fmtNumber(this.lang(), halalas / 100, 2);
  }

  count(n: number): string {
    return fmtNumber(this.lang(), n);
  }

  /** «دقيقة واحدة» / «دقيقتان» / «3 دقائق» … (BUG-5191's plural way). */
  minutes(n: number): string {
    this.lang();
    return translatePlural(this.translate, 'd3.ride.screens.sim.fees.minutes', n);
  }

  lineLabel(key: string): string {
    const r = this.result();
    if (key === 'distance') return this.t('d3.ride.screens.sim.line.distance', { km: fmtNumber(this.lang(), (r?.distanceMeters ?? 0) / 1000, 1) });
    if (key === 'time') return this.t('d3.ride.screens.sim.line.time', { min: fmtNumber(this.lang(), Math.round((r?.durationSeconds ?? 0) / 60)) });
    return this.t('d3.ride.screens.sim.line.' + key);
  }

  routeText(): string {
    const r = this.result();
    if (!r) return '';
    return this.t('d3.ride.screens.sim.route', {
      km: fmtNumber(this.lang(), r.distanceMeters / 1000, 1),
      min: fmtNumber(this.lang(), Math.round(r.durationSeconds / 60)),
    });
  }

  /** The picker's label: «الانطلاق» / «توقف 2» / «الوصول». */
  pointLabel(k: RideSimPointKind): string {
    const i = stopIndex(k);
    return i >= 0 ? this.t('d3.ride.screens.sim.stops.short', { n: this.count(i + 1) }) : this.t('d3.ride.screens.sim.' + k);
  }

  stopNumber(k: RideSimPointKind): number {
    return stopIndex(k) + 1;
  }

  /** «عبر توقف واحد» / «عبر توقفين» / «عبر 3 توقفات», under the route once priced through stops. */
  viaStops(n: number): string {
    this.lang();
    return translatePlural(this.translate, 'd3.ride.screens.sim.stops.via', n);
  }

  zoneName(code: string): string {
    const z = this.zones().find((x) => x.code === code);
    return (z && (this.lang() === 'en' ? z.nameEn ?? z.nameAr : z.nameAr ?? z.nameEn)) || code;
  }

  name(o: RidePricingOption): string {
    return (this.lang() === 'en' ? o.nameEn ?? o.nameAr : o.nameAr ?? o.nameEn) ?? o.code;
  }

  categoryName(code: string): string {
    const c = this.categories().find((x) => x.code === code);
    return c ? this.name(c) : code;
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
