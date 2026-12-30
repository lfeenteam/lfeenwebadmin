import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { A11yModule } from '@angular/cdk/a11y';
import { NgTemplateOutlet } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, from, of } from 'rxjs';
import { catchError, concatMap, map, switchMap } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import {
  RIDE_PAYMENT_METHODS, RIDE_TRIP_FEATURES, RideCityFeatures, RideLaunchFlags, RideLaunchStamp, RidePaymentKey, RideTripFeatureKey,
} from '../../interfaces/ride-launch.model';
import { RideZone } from '../../interfaces/ride-zones.model';
import { RIDE_LAUNCH_LOCAL_DATA, RideLaunchApi } from '../../services/ride-launch.service';
import { RIDE_ZONES_LOCAL_DATA, RideZonesApi } from '../../services/ride-zones.service';
import {
  RideLaunchShapeError, cityFeaturesBody, effectiveFeatures, effectivePayments, hasOwnFeatures, launchFlagBody, sameFeatures, zoneFlagRows,
} from '../../utils/ride-launch-normalize';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { parseRideMoneyError, rideMoneyErrorText } from '../../utils/ride-money-errors';
import { parseRideZonesError } from '../../utils/ride-zones-errors';

/** A part of the page and how far it loaded. `missing` = the relay isn't there or answers in a shape we can't read. */
export type LaunchPartStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'missing' | 'error';
type Filter = 'all' | 'changed' | 'off';
/** The cities table's filters (TAS-4085 redesign): every city, receiving requests, stopped, differs from the platform. */
export type LaunchRowFilter = 'all' | 'on' | 'off' | 'changed';
export type LaunchSortKey = 'name' | 'state' | 'diffs' | 'when';
/** A bulk on / off over the chosen cities, one zones request each (no bulk endpoint): progress and who failed. */
export interface LaunchBulkState {
  active: boolean;
  total: number;
  done: number;
  failed: string[];
  finished: boolean;
}
const SAVED_MS = 1300;
const FLASH_MS = 1200;
export const ALL_CITIES = '_all';

interface ConfirmState {
  title: string;
  body: string;
  cta: string;
  run: () => void;
}

/** The relays' own error codes, each with its message (d3.ride.launch.errors.*); others use the shared ones. */
const SAVE_ERRORS: Record<string, string> = {
  LAUNCH_FLAG_ZONE_NOT_FOUND: 'zoneNotFound',
  CITY_FEATURE_ZONE_NOT_FOUND: 'zoneNotFound',
  LAUNCH_FLAG_CATEGORY_NOT_FOUND: 'categoryNotFound',
  LAUNCH_FLAG_PAYMENT_METHOD_INVALID: 'methodInvalid',
  LAUNCH_FLAG_SCOPE_REQUIRED: 'scopeRequired',
  LAUNCH_FLAG_SCOPE_CONFLICT: 'scopeConflict',
};

const FEATURE_ICONS: Record<RideTripFeatureKey, string> = { chat: 'message', share: 'share', sos: 'shield-exclamation' };
const PAYMENT_ICONS: Record<RidePaymentKey, string> = { cash: 'cash', transfer: 'arrows-exchange', card: 'credit-card' };

/**
 * TAS-3726 (A-023) «إدارة الإطلاق والميزات»: open or close Ride per city without a release.
 *
 * One picker (all cities / one city, with search and the cities that differ as shortcuts) and the
 * chosen scope's settings as tiles: the city on / off (RideZonesApi, as on the zones page), its
 * payment methods (launch-flags) and the trip features (city-features). «All cities» is the
 * platform row of the trip features. Every save reads the relay back and checks the value really
 * changed; a part whose relay is missing shows as unavailable and the rest of the page still works.
 * RideZones.View opens the page; RideZones.Manage changes it.
 */
@Component({
  selector: 'app-ride-launch-features',
  standalone: true,
  imports: [A11yModule, NgTemplateOutlet, TranslateModule, TablerIconsModule, AppPluralPipe],
  templateUrl: './ride-launch-features.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-launch-features.component.scss'],
})
export class RideLaunchFeaturesComponent implements OnInit {
  private zonesApi = inject(RideZonesApi);
  private api = inject(RideLaunchApi);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly ALL = ALL_CITIES;
  readonly featureKeys = RIDE_TRIP_FEATURES;
  readonly featureIcons = FEATURE_ICONS;
  readonly paymentIcons = PAYMENT_ICONS;
  readonly futureItems = [
    { key: 'offerPrice', icon: 'tag' },
    { key: 'scheduled', icon: 'calendar-time' },
    { key: 'intercity', icon: 'route' },
  ];

  readonly zonesStatus = signal<LaunchPartStatus>('loading');
  readonly featuresStatus = signal<LaunchPartStatus>('loading');
  readonly flagsStatus = signal<LaunchPartStatus>('loading');
  readonly zones = signal<RideZone[]>([]);
  readonly features = signal<RideCityFeatures | null>(null);
  readonly flags = signal<RideLaunchFlags | null>(null);
  /** From payment-settings, read only with RideFinance.View; null = unknown (the card shows as any method). */
  readonly cardAvailable = signal<boolean | null>(null);

  readonly sel = signal<string>(ALL_CITIES);
  readonly saving = signal<string | null>(null);
  readonly confirm = signal<ConfirmState | null>(null);
  readonly pickerOpen = signal(false);
  readonly query = signal('');
  readonly filter = signal<Filter>('all');

  readonly canManage = computed(() => RIDE_LAUNCH_LOCAL_DATA || RIDE_ZONES_LOCAL_DATA || hasPermission(this.login.permissions(), 'RideZones.Manage'));
  readonly zone = computed(() => (this.sel() === ALL_CITIES ? null : this.zones().find((z) => z.code === this.sel()) ?? null));

  readonly sortedZones = computed(() => {
    this.lang();
    return [...this.zones()].sort((a, b) => this.zoneName(a).localeCompare(this.zoneName(b), this.translate.currentLang === 'en' ? 'en' : 'ar'));
  });
  readonly changedZones = computed(() => this.sortedZones().filter((z) => this.differs(z)));
  readonly counts = computed(() => ({ all: this.zones().length, changed: this.changedZones().length, off: this.zones().filter((z) => !z.isActive).length }));
  readonly pickerList = computed(() => {
    const q = this.query().trim().toLowerCase();
    const f = this.filter();
    return this.sortedZones().filter((z) =>
      (f === 'all' || (f === 'off' ? !z.isActive : this.differs(z))) &&
      (!q || z.code.includes(q) || z.nameAr.toLowerCase().includes(q) || z.nameEn.toLowerCase().includes(q)));
  });

  /** The trip features of the chosen scope, and whether a city has a row of its own. */
  readonly featureValues = computed(() => {
    const f = this.features();
    return f ? effectiveFeatures(f, this.zone()?.code ?? null) : null;
  });
  readonly ownFeatures = computed(() => {
    const f = this.features(); const z = this.zone();
    return !!f && !!z && hasOwnFeatures(f, z.code);
  });
  readonly ownFeatureCount = computed(() => this.features()?.zones.length ?? 0);
  readonly paymentValues = computed(() => {
    const f = this.flags(); const z = this.zone();
    return f && z ? effectivePayments(f, z.code) : null;
  });
  readonly paymentMethods = RIDE_PAYMENT_METHODS;
  readonly cardUnavailable = computed(() => this.cardAvailable() === false);

  /** The newest change the API stamps for this scope (trip features, payment methods). */
  readonly lastChange = computed<RideLaunchStamp | null>(() => {
    const z = this.zone();
    const f = this.features();
    const flags = this.flags();
    const rows: (RideLaunchStamp | null | undefined)[] = z
      ? [f?.zones.find((r) => r.zoneCode === z.code), ...(flags ? zoneFlagRows(flags, z.code) : [])]
      : [f?.platform];
    return rows.filter((r): r is RideLaunchStamp => !!r?.updatedAtUtc).sort((a, b) => (b.updatedAtUtc! > a.updatedAtUtc! ? 1 : -1))[0] ?? null;
  });

  // ── Cities table (TAS-4085 redesign) ───────────────────────────────────────
  readonly pageSize = 10;
  readonly rowFilter = signal<LaunchRowFilter>('all');
  readonly sortKey = signal<LaunchSortKey>('name');
  readonly sortDir = signal<1 | -1>(1);
  readonly page = signal(1);
  readonly rowFilters: LaunchRowFilter[] = ['all', 'on', 'off', 'changed'];
  readonly rowCounts = computed(() => {
    const z = this.zones();
    return { all: z.length, on: z.filter((x) => x.isActive).length, off: z.filter((x) => !x.isActive).length, changed: this.changedZones().length };
  });
  /** The table's cities: the filter, the search, then the chosen order. */
  readonly tableRows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const f = this.rowFilter();
    const rows = this.sortedZones().filter((z) =>
      (f === 'all' || (f === 'on' ? z.isActive : f === 'off' ? !z.isActive : this.differs(z))) &&
      (!q || z.code.includes(q) || z.nameAr.toLowerCase().includes(q) || z.nameEn.toLowerCase().includes(q)));
    const key = this.sortKey(), dir = this.sortDir();
    if (key === 'name') return dir === 1 ? rows : [...rows].reverse();
    const val = (z: RideZone): number | string =>
      key === 'state' ? (z.isActive ? 0 : 1) : key === 'diffs' ? this.diffLabels(z).length : this.stampOf(z)?.updatedAtUtc ?? '';
    return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x > y ? 1 : x < y ? -1 : 0) * dir; });
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.tableRows().length / this.pageSize)));
  readonly pageRows = computed(() => {
    const p = Math.min(this.page(), this.pages());
    return this.tableRows().slice((p - 1) * this.pageSize, p * this.pageSize);
  });
  readonly pageFrom = computed(() => (this.tableRows().length ? (Math.min(this.page(), this.pages()) - 1) * this.pageSize + 1 : 0));
  readonly pageTo = computed(() => Math.min(Math.min(this.page(), this.pages()) * this.pageSize, this.tableRows().length));

  /** The platform row's trip features, and how many cities follow it (no row of their own). */
  readonly platformValues = computed(() => { const f = this.features(); return f ? effectiveFeatures(f, null) : null; });
  readonly followCount = computed(() => { const f = this.features(); return f ? this.zones().filter((z) => !hasOwnFeatures(f, z.code)).length : 0; });
  /** A city with its own row whose values are the platform ones today (there is no way back to "follows" yet). */
  readonly sameAsPlatform = computed(() => {
    const v = this.featureValues(), pv = this.platformValues();
    return this.ownFeatures() && !!v && !!pv && sameFeatures(v, pv);
  });

  // ── Selection and bulk ─────────────────────────────────────────────────────
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly bulk = signal<LaunchBulkState | null>(null);
  readonly pagePicked = computed(() => { const rows = this.pageRows(); return rows.length > 0 && rows.every((z) => this.picked().has(z.code)); });

  // ── Side panel and feedback ────────────────────────────────────────────────
  /** The side panel is closing (its slide-out plays first). */
  readonly closing = signal(false);
  /** Which way the panel content slides in after «previous / next». */
  readonly navDir = signal<'next' | 'prev' | null>(null);
  readonly drawerIndex = computed(() => { const z = this.zone(); return z ? this.tableRows().findIndex((x) => x.code === z.code) : -1; });
  /** A switch that just saved (a tick for a moment), or just failed (a short shake). */
  readonly savedKey = signal<string | null>(null);
  readonly shakeKey = signal<string | null>(null);
  /** Cities whose row just changed (a short highlight), and a platform change (the features column of the cities that follow it). */
  readonly flash = signal<ReadonlySet<string>>(new Set());
  readonly platformFlash = signal(false);
  private timers: ReturnType<typeof setTimeout>[] = [];

  /**
   * Motions that replay on a change of value (the element stays, so CSS alone would not restart):
   * a filter count that changed jumps, the chosen-cities count jumps, the trip features badge pops
   * when the city gets / loses its own row, and the panel content slides in after «previous / next».
   */
  private prevCounts: Record<string, number> | null = null;
  private prevCode: string | null = null;
  private prevPicked = 0;
  private prevOwn: boolean | null = null;
  private readonly motion = effect(() => {
    const counts: Record<string, number> = this.rowCounts();
    const code = this.zone()?.code ?? null, dir = this.navDir(), n = this.picked().size, own = this.ownFeatures();
    untracked(() => {
      const changed = this.prevCounts ? Object.keys(counts).filter((k) => this.prevCounts![k] !== counts[k]) : [];
      const moved = code && this.prevCode && code !== this.prevCode ? dir : null;
      const bump = n > 0 && n !== this.prevPicked;
      const badge = this.prevOwn !== null && own !== this.prevOwn && code === this.prevCode;
      this.prevCounts = { ...counts }; this.prevCode = code; this.prevPicked = n; this.prevOwn = own;
      if (!changed.length && !moved && !bump && !badge) return;
      setTimeout(() => {
        const root = this.host.nativeElement;
        const jump: Keyframe[] = [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }];
        changed.forEach((f) => this.play(root.querySelector(`.rl-filter[data-filter="${f}"] .rl-count`), jump, 450));
        if (bump) this.play(root.querySelector('.rl-bulk-n'), jump, 400);
        if (badge) this.play(root.querySelector('.rl-badge'), [{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'none' }], 350);
        if (moved) {
          // «Next» comes from the reading end: the left on the Arabic page, the right on the English one.
          const rtl = getComputedStyle(root).direction !== 'ltr';
          const from = (moved === 'next') === rtl ? -24 : 24;
          this.play(root.querySelector('.rl-d-body'), [{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'none' }], 300);
        }
      });
    });
  });

  private play(el: Element | null, frames: Keyframe[], ms: number): void {
    if (!el || typeof (el as HTMLElement).animate !== 'function') return;
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    (el as HTMLElement).animate(frames, { duration: ms, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.timers.forEach(clearTimeout));
    const city = this.route.snapshot.queryParamMap.get('city');
    if (city) this.sel.set(city);
    this.loadZones();
    this.loadFeatures();
    this.loadFlags();
    // Only for admins who may read it; others see the card like any method (no 403 asked for).
    if (RIDE_LAUNCH_LOCAL_DATA || hasPermission(this.login.permissions(), 'RideFinance.View')) {
      this.api.cardAvailable().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((v) => this.cardAvailable.set(v));
    }
  }

  // ── Loading ────────────────────────────────────────────────────────────────

  loadZones(): void {
    this.zonesStatus.set('loading');
    this.zonesApi.listZones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (z) => {
        this.zones.set(z);
        this.zonesStatus.set('ready');
        if (this.sel() !== ALL_CITIES && !z.some((x) => x.code === this.sel())) this.select(ALL_CITIES);
      },
      error: (err) => this.zonesStatus.set(this.statusOf(err)),
    });
  }

  loadFeatures(): void {
    this.featuresStatus.set('loading');
    this.api.cityFeatures().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (f) => { this.features.set(f); this.featuresStatus.set('ready'); },
      error: (err) => this.featuresStatus.set(this.statusOf(err)),
    });
  }

  loadFlags(): void {
    this.flagsStatus.set('loading');
    this.api.launchFlags().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (f) => { this.flags.set(f); this.flagsStatus.set('ready'); },
      error: (err) => this.flagsStatus.set(this.statusOf(err)),
    });
  }

  retry(): void {
    this.loadZones();
    if (this.featuresStatus() !== 'ready') this.loadFeatures();
    if (this.flagsStatus() !== 'ready') this.loadFlags();
  }

  private statusOf(err: unknown): LaunchPartStatus {
    if (err instanceof RideLaunchShapeError) return 'missing';
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    if (status === 404 || status === 405) return 'missing';
    const e = parseRideMoneyError(err);
    if (e.target === 'forbidden') return 'forbidden';
    if (e.target === 'unavailable') return 'unavailable';
    return 'error';
  }

  // ── Picker ─────────────────────────────────────────────────────────────────

  select(code: string): void {
    this.sel.set(code);
    this.pickerOpen.set(false);
    this.router.navigate([], { relativeTo: this.route, queryParams: { city: code === ALL_CITIES ? null : code }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  togglePicker(): void {
    const open = !this.pickerOpen();
    this.pickerOpen.set(open);
    if (open) queueMicrotask(() => this.host.nativeElement.querySelector<HTMLInputElement>('.rl-pop input')?.focus());
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.pickerOpen() && !this.host.nativeElement.querySelector('.rl-combo')?.contains(e.target as Node)) this.pickerOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.confirm()) this.confirm.set(null);
    else if (this.pickerOpen()) this.pickerOpen.set(false);
    else if (this.zone()) this.closeCity();
  }

  differs(z: RideZone): boolean {
    if (!z.isActive) return true;
    const f = this.features();
    if (f && hasOwnFeatures(f, z.code)) return true;
    const p = this.flags();
    if (!p) return false;
    const v = effectivePayments(p, z.code);
    return RIDE_PAYMENT_METHODS.some((m) => !v[m]);
  }

  /** What differs in a city, as short labels for the picker. */
  diffLabels(z: RideZone): string[] {
    if (!z.isActive) return [this.t('d3.ride.launch.cityOff')];
    const out: string[] = [];
    const p = this.flags();
    if (p) { const v = effectivePayments(p, z.code); for (const m of RIDE_PAYMENT_METHODS) if (!v[m]) out.push(this.t('d3.ride.launch.offLabel', { name: this.t(`d3.ride.launch.payment.${m}.name`) })); }
    const f = this.features();
    if (f && hasOwnFeatures(f, z.code)) out.push(this.t('d3.ride.launch.ownSettings'));
    return out;
  }

  // ── Changes ────────────────────────────────────────────────────────────────

  toggleCity(): void {
    const z = this.zone();
    if (!z || !this.canManage() || this.saving()) return;
    const next = !z.isActive;
    const run = () => {
      this.saving.set('city');
      this.zonesApi.updateZone(z.code, { isActive: next }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (saved) => {
          this.saving.set(null);
          this.zones.update((list) => list.map((x) => (x.code === saved.code ? saved : x)));
          this.markSaved('city', saved.code);
          this.toastr.success(this.t(next ? 'd3.ride.launch.toast.cityOn' : 'd3.ride.launch.toast.cityOff', { name: this.zoneName(z) }));
        },
        error: (err) => {
          this.saving.set(null);
          this.markFailed('city');
          this.toastr.error(this.t(parseRideZonesError(err).messageKey));
        },
      });
    };
    if (next) run();
    else this.confirm.set({ title: this.t('d3.ride.launch.confirm.cityTitle', { name: this.zoneName(z) }), body: this.t('d3.ride.launch.confirm.cityBody'), cta: this.t('d3.ride.launch.confirm.stop'), run });
  }

  togglePayment(m: RidePaymentKey): void {
    const z = this.zone(); const p = this.flags(); const cur = this.paymentValues();
    if (!z || !p || !cur || !this.canManage() || this.saving()) return;
    const next = { ...cur, [m]: !cur[m] };
    // Ride doesn't refuse closing every method; the page keeps one open (a city nobody can pay in).
    const usable = RIDE_PAYMENT_METHODS.filter((k) => !(k === 'card' && this.cardUnavailable()));
    if (!usable.some((k) => next[k])) { this.toastr.warning(this.t('d3.ride.launch.errors.lastMethod')); return; }
    const label = this.t(`d3.ride.launch.payment.${m}.name`);
    this.save(`p:${m}`, this.api.setLaunchFlag(launchFlagBody(z.code, m, next[m])).pipe(switchMap(() => this.api.launchFlags())), (fresh: RideLaunchFlags) => {
      this.flags.set(fresh);
      return effectivePayments(fresh, z.code)[m] === next[m];
    }, this.t(next[m] ? 'd3.ride.launch.toast.on' : 'd3.ride.launch.toast.off', { name: label, scope: this.zoneName(z) }), z.code);
  }

  toggleFeature(k: RideTripFeatureKey): void {
    const f = this.features(); const cur = this.featureValues();
    if (!f || !cur || !this.canManage() || this.saving()) return;
    const z = this.zone();
    const next = { ...cur, [k]: !cur[k] };
    const name = this.t(`d3.ride.launch.feature.${k}.name`);
    const scope = z ? this.zoneName(z) : this.t('d3.ride.launch.allCities');
    const run = () => this.save(`f:${k}`, this.api.setCityFeatures(cityFeaturesBody(z?.code ?? null, next)).pipe(switchMap(() => this.api.cityFeatures())), (fresh: RideCityFeatures) => {
      this.features.set(fresh);
      return effectiveFeatures(fresh, z?.code ?? null)[k] === next[k];
    }, this.t(next[k] ? 'd3.ride.launch.toast.on' : 'd3.ride.launch.toast.off', { name, scope }), z?.code ?? null);
    if (next[k]) { run(); return; }
    if (!z) {
      const affected = this.zones().filter((x) => !hasOwnFeatures(f, x.code)).length;
      this.confirm.set({
        title: this.t('d3.ride.launch.confirm.allTitle', { name }),
        // The city word agrees with the total (2 → «من مدينتين», 5 → «من 5 مدن»).
        body: translatePlural(this.translate, 'd3.ride.launch.confirm.allBody', this.zones().length, { n: affected }) + (k === 'sos' ? ' ' + this.t('d3.ride.launch.confirm.sosNote') : ''),
        cta: this.t('d3.ride.launch.confirm.stop'), run,
      });
    } else if (k === 'sos') {
      this.confirm.set({ title: this.t('d3.ride.launch.confirm.sosTitle', { name: scope }), body: this.t('d3.ride.launch.confirm.sosBody'), cta: this.t('d3.ride.launch.confirm.hide'), run });
    } else run();
  }

  confirmRun(): void {
    const c = this.confirm();
    this.confirm.set(null);
    c?.run();
  }

  /** Sends a change, reads the part back and checks it really changed before saying so. */
  private save<T>(key: string, call: Observable<T>, applied: (fresh: T) => boolean, done: string, code: string | null = null): void {
    this.saving.set(key);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (fresh) => {
        this.saving.set(null);
        if (applied(fresh)) {
          this.markSaved(key, code);
          this.toastr.success(done);
        } else {
          this.markFailed(key);
          this.toastr.error(this.t('d3.ride.launch.errors.notSaved'));
        }
      },
      error: (err) => {
        this.saving.set(null);
        this.markFailed(key);
        const e = parseRideMoneyError(err);
        const own = e.errorCode ? SAVE_ERRORS[e.errorCode] : undefined;
        this.toastr.error(own ? this.t(`d3.ride.launch.errors.${own}`) : rideMoneyErrorText(this.translate, e));
      },
    });
  }

  // ── Table ──────────────────────────────────────────────────────────────────

  setRowFilter(f: LaunchRowFilter): void {
    this.rowFilter.set(f);
    this.page.set(1);
  }

  setSort(key: LaunchSortKey): void {
    if (this.sortKey() === key) this.sortDir.update((d) => (d === 1 ? -1 : 1));
    else { this.sortKey.set(key); this.sortDir.set(1); }
  }

  goPage(n: number): void {
    this.page.set(Math.min(Math.max(1, n), this.pages()));
  }

  onSearch(v: string): void {
    this.query.set(v);
    this.page.set(1);
  }

  /** A row keyboard: Enter / Space opens the city (the checkbox keeps its own keys). */
  onRowKey(e: KeyboardEvent, z: RideZone): void {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.openCity(z.code); }
  }

  featuresOf(z: RideZone) {
    const f = this.features();
    return f ? effectiveFeatures(f, z.code) : null;
  }

  paymentsOf(z: RideZone) {
    const f = this.flags();
    return f ? effectivePayments(f, z.code) : null;
  }

  isOwn(z: RideZone): boolean {
    const f = this.features();
    return !!f && hasOwnFeatures(f, z.code);
  }

  featuresOnCount(z: RideZone): number {
    const v = this.featuresOf(z);
    return v ? RIDE_TRIP_FEATURES.filter((k) => v[k]).length : 0;
  }

  /** The newest change the API stamps for one city (its trip features and payment rows). */
  stampOf(z: RideZone): RideLaunchStamp | null {
    const f = this.features(), flags = this.flags();
    const rows: (RideLaunchStamp | null | undefined)[] = [f?.zones.find((r) => r.zoneCode === z.code), ...(flags ? zoneFlagRows(flags, z.code) : [])];
    return rows.filter((r): r is RideLaunchStamp => !!r?.updatedAtUtc).sort((a, b) => (b.updatedAtUtc! > a.updatedAtUtc! ? 1 : -1))[0] ?? null;
  }

  // ── Side panel ─────────────────────────────────────────────────────────────

  openCity(code: string): void {
    this.navDir.set(null);
    this.closing.set(false);
    this.select(code);
  }

  /** Slides the panel out, then back to «all cities» (the link loses ?city=). */
  closeCity(): void {
    if (!this.zone() || this.closing()) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { this.select(ALL_CITIES); return; }
    this.closing.set(true);
    this.later(240, () => { this.closing.set(false); this.select(ALL_CITIES); });
  }

  /** The previous / next city of the table as it is filtered and ordered now. */
  move(step: 1 | -1): void {
    const rows = this.tableRows(), next = rows[this.drawerIndex() + step];
    if (!next || this.saving()) return;
    this.navDir.set(step === 1 ? 'next' : 'prev');
    this.select(next.code);
  }

  // ── Selection and bulk ─────────────────────────────────────────────────────

  togglePick(code: string): void {
    const s = new Set(this.picked());
    if (s.has(code)) s.delete(code); else s.add(code);
    this.picked.set(s);
  }

  togglePickPage(): void {
    const s = new Set(this.picked()), all = this.pagePicked();
    for (const z of this.pageRows()) { if (all) s.delete(z.code); else s.add(z.code); }
    this.picked.set(s);
  }

  clearPicked(): void {
    this.picked.set(new Set());
  }

  /** Turning several cities off asks first (as one city does); on runs at once. */
  askBulk(active: boolean): void {
    if (!this.canManage() || this.bulk() || !this.picked().size) return;
    if (active) { this.runBulk(true); return; }
    const n = this.picked().size;
    this.confirm.set({
      title: translatePlural(this.translate, 'd3.ride.launch.bulk.offTitle', n),
      body: this.t('d3.ride.launch.confirm.cityBody'),
      cta: this.t('d3.ride.launch.confirm.stop'),
      run: () => this.runBulk(false),
    });
  }

  /** One zones request per city, in turn: the bar counts them, each row lights up when done; failures stay chosen. */
  private runBulk(active: boolean): void {
    const codes = [...this.picked()].filter((c) => this.zones().some((z) => z.code === c));
    if (!codes.length) return;
    this.bulk.set({ active, total: codes.length, done: 0, failed: [], finished: false });
    from(codes).pipe(
      concatMap((code) => this.zonesApi.updateZone(code, { isActive: active }).pipe(
        map((saved) => ({ code, saved: saved as RideZone | null })),
        catchError(() => of({ code, saved: null as RideZone | null })),
      )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: ({ code, saved }) => {
        if (saved) {
          this.zones.update((list) => list.map((x) => (x.code === saved.code ? saved : x)));
          this.flashRows([code]);
        }
        this.bulk.update((b) => b && { ...b, done: b.done + 1, failed: saved ? b.failed : [...b.failed, code] });
      },
      complete: () => {
        const b = this.bulk();
        if (!b) return;
        this.bulk.set({ ...b, finished: true });
        this.picked.set(new Set(b.failed));
        if (b.failed.length) this.toastr.error(translatePlural(this.translate, 'd3.ride.launch.bulk.failed', b.failed.length));
        else this.toastr.success(translatePlural(this.translate, active ? 'd3.ride.launch.bulk.doneOn' : 'd3.ride.launch.bulk.doneOff', b.total));
        this.later(1600, () => this.bulk.set(null));
      },
    });
  }

  // ── Feedback ───────────────────────────────────────────────────────────────

  private markSaved(key: string, code: string | null): void {
    this.savedKey.set(key);
    this.later(SAVED_MS, () => { if (this.savedKey() === key) this.savedKey.set(null); });
    if (code) this.flashRows([code]);
    else if (key.startsWith('f:')) { this.platformFlash.set(true); this.later(FLASH_MS, () => this.platformFlash.set(false)); }
  }

  private markFailed(key: string): void {
    this.shakeKey.set(key);
    this.later(450, () => { if (this.shakeKey() === key) this.shakeKey.set(null); });
  }

  private flashRows(codes: string[]): void {
    this.flash.update((s) => new Set([...s, ...codes]));
    this.later(FLASH_MS, () => this.flash.update((s) => { const n = new Set(s); codes.forEach((c) => n.delete(c)); return n; }));
  }

  private later(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  zoneName(z: RideZone): string {
    return (this.translate.currentLang === 'en' ? z.nameEn : z.nameAr) || z.nameAr || z.code;
  }

  date(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
