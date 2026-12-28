import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { A11yModule } from '@angular/cdk/a11y';
import { NgTemplateOutlet } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import {
  RIDE_TRIP_FEATURES, RideCityFeatures, RideLaunchFlags, RideLaunchStamp, RidePaymentKey, RideTripFeatureKey,
} from '../../interfaces/ride-launch.model';
import { RideZone } from '../../interfaces/ride-zones.model';
import { RIDE_LAUNCH_LOCAL_DATA, RideLaunchApi } from '../../services/ride-launch.service';
import { RIDE_ZONES_LOCAL_DATA, RideZonesApi } from '../../services/ride-zones.service';
import {
  RideLaunchShapeError, cityFeaturesBody, effectiveFeatures, effectivePayments, hasOwnFeatures, launchFlagsBodies,
} from '../../utils/ride-launch-normalize';
import { parseRideMoneyError, rideMoneyErrorText } from '../../utils/ride-money-errors';
import { parseRideZonesError } from '../../utils/ride-zones-errors';

/** A part of the page and how far it loaded. `missing` = the relay isn't there or answers in a shape we can't read. */
export type LaunchPartStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'missing' | 'error';
type Filter = 'all' | 'changed' | 'off';
export const ALL_CITIES = '_all';

interface ConfirmState {
  title: string;
  body: string;
  cta: string;
  run: () => void;
}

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
  imports: [A11yModule, NgTemplateOutlet, TranslateModule, TablerIconsModule],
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
  readonly paymentMethods = computed(() => this.flags()?.methods ?? []);
  readonly cardUnavailable = computed(() => this.flags()?.cardAvailable === false);

  /** The newest change the API stamps for this scope (trip features, payment methods). */
  readonly lastChange = computed<RideLaunchStamp | null>(() => {
    const z = this.zone();
    const f = this.features();
    const rows: (RideLaunchStamp | null | undefined)[] = z
      ? [f?.zones.find((r) => r.zoneCode === z.code), this.flags()?.rows.find((r) => r.zoneCode === z.code)]
      : [f?.platform];
    return rows.filter((r): r is RideLaunchStamp => !!r?.updatedAtUtc).sort((a, b) => (b.updatedAtUtc! > a.updatedAtUtc! ? 1 : -1))[0] ?? null;
  });

  ngOnInit(): void {
    const city = this.route.snapshot.queryParamMap.get('city');
    if (city) this.sel.set(city);
    this.loadZones();
    this.loadFeatures();
    this.loadFlags();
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
  }

  differs(z: RideZone): boolean {
    if (!z.isActive) return true;
    const f = this.features();
    if (f && hasOwnFeatures(f, z.code)) return true;
    const p = this.flags();
    if (!p) return false;
    const v = effectivePayments(p, z.code);
    return p.methods.some((m) => !v[m]);
  }

  /** What differs in a city, as short labels for the picker. */
  diffLabels(z: RideZone): string[] {
    if (!z.isActive) return [this.t('d3.ride.launch.cityOff')];
    const out: string[] = [];
    const p = this.flags();
    if (p) { const v = effectivePayments(p, z.code); for (const m of p.methods) if (!v[m]) out.push(this.t('d3.ride.launch.offLabel', { name: this.t(`d3.ride.launch.payment.${m}.name`) })); }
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
          this.toastr.success(this.t(next ? 'd3.ride.launch.toast.cityOn' : 'd3.ride.launch.toast.cityOff', { name: this.zoneName(z) }));
        },
        error: (err) => {
          this.saving.set(null);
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
    const usable = p.methods.filter((k) => !(k === 'card' && this.cardUnavailable()));
    if (!usable.some((k) => next[k])) { this.toastr.warning(this.t('d3.ride.launch.errors.lastMethod')); return; }
    const bodies = launchFlagsBodies(p.shape, z.code, next, m);
    const label = this.t(`d3.ride.launch.payment.${m}.name`);
    this.save(`p:${m}`, this.api.setLaunchFlags(bodies).pipe(switchMap(() => this.api.launchFlags())), (fresh: RideLaunchFlags) => {
      this.flags.set(fresh);
      return effectivePayments(fresh, z.code)[m] === next[m];
    }, this.t(next[m] ? 'd3.ride.launch.toast.on' : 'd3.ride.launch.toast.off', { name: label, scope: this.zoneName(z) }));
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
    }, this.t(next[k] ? 'd3.ride.launch.toast.on' : 'd3.ride.launch.toast.off', { name, scope }));
    if (next[k]) { run(); return; }
    if (!z) {
      const affected = this.zones().filter((x) => !hasOwnFeatures(f, x.code)).length;
      this.confirm.set({
        title: this.t('d3.ride.launch.confirm.allTitle', { name }),
        body: this.t('d3.ride.launch.confirm.allBody', { n: affected, total: this.zones().length }) + (k === 'sos' ? ' ' + this.t('d3.ride.launch.confirm.sosNote') : ''),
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
  private save<T>(key: string, call: Observable<T>, applied: (fresh: T) => boolean, done: string): void {
    this.saving.set(key);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (fresh) => {
        this.saving.set(null);
        if (applied(fresh)) this.toastr.success(done);
        else this.toastr.error(this.t('d3.ride.launch.errors.notSaved'));
      },
      error: (err) => {
        this.saving.set(null);
        this.toastr.error(rideMoneyErrorText(this.translate, parseRideMoneyError(err)));
      },
    });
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
