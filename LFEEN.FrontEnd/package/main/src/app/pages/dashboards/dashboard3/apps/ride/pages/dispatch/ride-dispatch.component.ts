import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { map } from 'rxjs/operators';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { RideDispatchMonitor, RideDispatchOutcome } from '../../interfaces/ride-admin-screens.model';
import { RIDE_ADMIN_SCREENS_LOCAL_DATA, RideAdminScreensApi, RideScreenOption } from '../../services/ride-admin-screens.service';
import { fmtDateTime, fmtDuration, fmtNumber, fmtPercent } from '../../utils/ride-admin-screens-format';

type Status = 'loading' | 'ready' | 'error';

const OUTCOME_TONE: Record<RideDispatchOutcome, string> = {
  accepted_first: 'is-ok',
  accepted_later: 'is-info',
  no_driver: 'is-bad',
  rider_cancelled: '',
};

/**
 * TAS-3674 (A-015) «مراقبة التوزيع»: how today's requests found a captain — three counts, the latest
 * dispatch attempts and why captains were left out. Read only. Negotiation («اقترح سعرك»: counter
 * offers, rider offers) is TAS-3832 and has no place here yet.
 */
@Component({
  selector: 'app-ride-dispatch',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-dispatch.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-dispatch.component.scss'],
})
export class RideDispatchComponent implements OnInit {
  private api = inject(RideAdminScreensApi);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly localData = RIDE_ADMIN_SCREENS_LOCAL_DATA;
  readonly status = signal<Status>('loading');
  readonly refreshing = signal(false);
  readonly data = signal<RideDispatchMonitor | null>(null);
  readonly zones = signal<RideScreenOption[]>([]);
  readonly categories = signal<RideScreenOption[]>([]);

  readonly kpis = computed(() => {
    const d = this.data();
    const l = this.lang();
    if (!d) return [];
    return [
      { key: 'firstOffer', icon: 'check', value: fmtPercent(l, d.firstOfferAcceptRate), tone: '' },
      { key: 'assignTime', icon: 'clock', value: this.duration(d.avgAssignSeconds), tone: '' },
      { key: 'unassigned', icon: 'alert-triangle', value: fmtNumber(l, d.unassignedToday), tone: d.unassignedToday > 0 ? 'is-warn' : '' },
    ];
  });

  readonly updated = computed(() => fmtDateTime(this.lang(), this.data()?.updatedAtUtc ?? null));

  ngOnInit(): void {
    this.load();
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
    this.api.categories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((c) => this.categories.set(c));
  }

  load(): void {
    if (this.data()) this.refreshing.set(true);
    else this.status.set('loading');
    this.api.dispatchMonitor().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => { this.data.set(d); this.status.set('ready'); this.refreshing.set(false); },
      error: () => { this.refreshing.set(false); if (!this.data()) this.status.set('error'); },
    });
  }

  outcomeTone(o: RideDispatchOutcome): string {
    return OUTCOME_TONE[o];
  }

  duration(seconds: number): string {
    return fmtDuration(seconds, { sec: this.t('d3.ride.screens.units.sec'), min: this.t('d3.ride.screens.units.min') });
  }

  plural(key: 'captains' | 'waves', n: number): string {
    this.lang();
    return translatePlural(this.translate, 'd3.ride.screens.dispatch.' + key, n);
  }

  share(n: number): string {
    return fmtPercent(this.lang(), n);
  }

  name(list: RideScreenOption[], code: string): string {
    const o = list.find((x) => x.code === code);
    if (!o) return code;
    return this.lang() === 'en' ? o.nameEn : o.nameAr;
  }

  zoneName(code: string): string {
    return this.name(this.zones(), code);
  }

  categoryName(code: string): string {
    return this.name(this.categories(), code);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
