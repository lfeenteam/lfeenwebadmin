import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { map } from 'rxjs/operators';
import { RidePriceLineKey, RidePriceSimulation, RidePriceSimulationInput } from '../../interfaces/ride-admin-screens.model';
import {
  RIDE_ADMIN_SCREENS_LOCAL_DATA, RideAdminScreensApi, RideScreenError, RideScreenOption,
} from '../../services/ride-admin-screens.service';
import { fmtNumber, fmtPercent } from '../../utils/ride-admin-screens-format';

type Status = 'idle' | 'calculating' | 'ready' | 'routeFailed' | 'error';

/** The breakdown rows in the design's order; a zero minimum top-up / airport fee is left out. */
const LINES: RidePriceLineKey[] = ['baseFare', 'distance', 'time', 'minimumTopUp', 'airportFee', 'total', 'commission'];
const OPTIONAL: RidePriceLineKey[] = ['minimumTopUp', 'airportFee'];

/** Now in Riyadh, as a datetime-local value. */
function riyadhNow(): string {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 16);
}

/**
 * TAS-3674 (A-019) «محاكاة سعر رحلة»: one trip priced by the published pricing version and by the
 * draft waiting for approval, side by side, with the change in riyals and percent. Nothing is
 * saved. A failed route gives no price at all (no made-up number). The negotiation limits of the
 * design (lowest rider offer, highest captain offer) belong to «اقترح سعرك» (TAS-3832).
 */
@Component({
  selector: 'app-ride-price-simulation',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-price-simulation.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-price-simulation.component.scss'],
})
export class RidePriceSimulationComponent implements OnInit {
  private api = inject(RideAdminScreensApi);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly localData = RIDE_ADMIN_SCREENS_LOCAL_DATA;
  readonly zones = signal<RideScreenOption[]>([]);
  readonly categories = signal<RideScreenOption[]>([]);

  readonly form = signal<RidePriceSimulationInput>({ from: '', to: '', zoneCode: 'riyadh', categoryKey: 'economy', at: riyadhNow() });
  readonly touched = signal(false);
  readonly status = signal<Status>('idle');
  readonly result = signal<RidePriceSimulation | null>(null);
  /** The input the shown result was priced for (the form may have changed since). */
  readonly pricedFor = signal<RidePriceSimulationInput | null>(null);

  readonly missing = computed(() => ({ from: !this.form().from.trim(), to: !this.form().to.trim() }));
  readonly stale = computed(() => {
    const p = this.pricedFor();
    return !!p && JSON.stringify(p) !== JSON.stringify(this.form());
  });

  readonly rows = computed(() => {
    const r = this.result();
    if (!r) return [];
    return LINES.filter((k) => !OPTIONAL.includes(k) || r.published.lines[k] > 0 || (r.draft?.lines[k] ?? 0) > 0).map((k) => ({
      key: k,
      published: r.published.lines[k],
      draft: r.draft ? r.draft.lines[k] : null,
      changed: !!r.draft && r.draft.lines[k] !== r.published.lines[k],
    }));
  });

  /** The draft's change to the final price. */
  readonly delta = computed(() => {
    const r = this.result();
    if (!r?.draft) return null;
    const diff = Math.round((r.draft.lines.total - r.published.lines.total) * 100) / 100;
    return { diff, pct: r.published.lines.total ? diff / r.published.lines.total : 0 };
  });

  ngOnInit(): void {
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
    this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((c) => this.categories.set(c));
  }

  patch(part: Partial<RidePriceSimulationInput>): void {
    this.form.update((f) => ({ ...f, ...part }));
  }

  calculate(): void {
    this.touched.set(true);
    const m = this.missing();
    if (m.from || m.to || this.status() === 'calculating') return;
    const input = { ...this.form() };
    this.status.set('calculating');
    this.api.simulatePrice(input).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (r) => { this.result.set(r); this.pricedFor.set(input); this.status.set('ready'); },
      error: (err) => {
        this.result.set(null);
        this.pricedFor.set(null);
        this.status.set(err instanceof RideScreenError && err.code === 'route_failed' ? 'routeFailed' : 'error');
      },
    });
  }

  money(n: number): string {
    return fmtNumber(this.lang(), n, 2);
  }

  signedMoney(n: number): string {
    return (n > 0 ? '+' : n < 0 ? '−' : '') + fmtNumber(this.lang(), Math.abs(n), 2);
  }

  percent(n: number): string {
    return fmtPercent(this.lang(), Math.abs(n), 1);
  }

  lineLabel(key: RidePriceLineKey): string {
    const r = this.result();
    if (key === 'distance') return this.t('d3.ride.screens.sim.line.distance', { km: fmtNumber(this.lang(), r?.distanceKm ?? 0, 1) });
    if (key === 'time') return this.t('d3.ride.screens.sim.line.time', { min: fmtNumber(this.lang(), r?.durationMin ?? 0) });
    if (key === 'commission') return this.t('d3.ride.screens.sim.line.commission', { rate: fmtPercent(this.lang(), r?.published.commissionRate ?? 0) });
    return this.t('d3.ride.screens.sim.line.' + key);
  }

  routeText(): string {
    const r = this.result();
    if (!r) return '';
    return this.t('d3.ride.screens.sim.route', { km: fmtNumber(this.lang(), r.distanceKm, 1), min: fmtNumber(this.lang(), r.durationMin) });
  }

  name(o: RideScreenOption): string {
    return this.lang() === 'en' ? o.nameEn : o.nameAr;
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
