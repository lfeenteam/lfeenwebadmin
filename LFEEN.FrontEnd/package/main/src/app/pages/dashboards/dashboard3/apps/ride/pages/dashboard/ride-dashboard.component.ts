import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { combineLatest, of } from 'rxjs';
import { catchError, map, startWith, switchMap } from 'rxjs/operators';
import { RideDashboardService } from '../../services/ride-dashboard.service';
import {
  RideAttentionItem, RideDashboard, RideDashboardPeriod, RideKpi, RideTripListItem,
} from '../../interfaces/ride-dashboard.model';
import { RideRiyalComponent } from '../../components/ride-riyal.component';

type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

/** The design's order; each card reads its KPI from the response by key. */
const KPI_CARDS = [
  { key: 'lfeen_commission', labelKey: 'commission', icon: 'cash' },
  { key: 'completed_trips', labelKey: 'completedTrips', icon: 'check' },
  { key: 'online_captains', labelKey: 'onlineCaptains', icon: 'user' },
  { key: 'cancellation_rate', labelKey: 'cancelRate', icon: 'x' },
] as const;

const COMPARE_KEY: Record<RideDashboardPeriod, string> = {
  today: 'vsYesterday',
  week: 'vsPrevWeek',
  month: 'vsPrevMonth',
};

const LIVE_STATUSES = new Set(['requested', 'assigned', 'arriving', 'arrived', 'in_progress']);
const ENDED_STATUSES = new Set(['cancelled', 'no_captain', 'expired', 'no_show']);

/** The "needs a decision" items this page knows how to show, and where each one leads. */
const ATTENTION_VIEW: Record<string, { textKey: string; icon: string; slug: string }> = {
  sos_active: { textKey: 'sos', icon: 'shield-exclamation', slug: 'sos' },
  driver_reviews_waiting: { textKey: 'approvals', icon: 'alert-triangle', slug: 'approvals' },
};

interface ViewState {
  status: 'loading' | 'ready' | 'error' | 'forbidden';
  data: RideDashboard | null;
}

/** Lfeen Ride's dashboard (design A-002): the period's numbers, what needs a decision, the latest trips. */
@Component({
  selector: 'app-ride-dashboard',
  standalone: true,
  imports: [RouterLink, TranslateModule, TablerIconsModule, DatePipe, RideRiyalComponent],
  templateUrl: './ride-dashboard.component.html',
  styleUrl: './ride-dashboard.component.scss',
})
export class RideDashboardComponent {
  private service = inject(RideDashboardService);
  private translate = inject(TranslateService);

  /** The Arabic riyal sign goes on the left of the commission; English keeps "SAR" after it (same check as app-ride-riyal). */
  riyalLeads(): boolean {
    return this.translate.currentLang !== 'en';
  }

  readonly periods: RideDashboardPeriod[] = ['today', 'week', 'month'];
  readonly period = signal<RideDashboardPeriod>('today');
  private reload = signal(0);

  readonly state = signal<ViewState>({ status: 'loading', data: null });

  readonly kpis = computed(() => {
    const data = this.state().data;
    const period = this.period();
    return KPI_CARDS.map((card) => {
      const kpi = data?.kpis.find((k) => k.key === card.key) ?? null;
      return { ...card, kpi, ...this.kpiView(card.key, kpi, period) };
    });
  });

  readonly attention = computed(() =>
    (this.state().data?.attention ?? [])
      .filter((item) => ATTENTION_VIEW[item.key])
      .map((item) => ({ ...item, view: ATTENTION_VIEW[item.key], since: this.elapsed(item.oldestAtUtc) }))
  );

  readonly criticalCount = computed(() => this.attention().filter((a) => a.severity === 'critical').length);
  readonly warningCount = computed(() => this.attention().filter((a) => a.severity !== 'critical').length);

  readonly trips = computed(() => this.state().data?.recentTrips ?? []);

  constructor() {
    combineLatest([toObservable(this.period), toObservable(this.reload)])
      .pipe(
        switchMap(([period]) =>
          this.service.get(period).pipe(
            map((data): ViewState => ({ status: 'ready', data })),
            catchError((err: HttpErrorResponse) =>
              of<ViewState>({ status: err?.status === 403 ? 'forbidden' : 'error', data: null })
            ),
            // Keep the previous numbers on screen while another period loads.
            startWith<ViewState>({ status: 'loading', data: this.state().data })
          )
        ),
        takeUntilDestroyed()
      )
      .subscribe((state) => this.state.set(state));
  }

  retry(): void {
    this.reload.update((n) => n + 1);
  }

  /** Short trip reference for the table (the id is a GUID). */
  tripRef(trip: RideTripListItem): string {
    return trip.tripId.slice(0, 8).toUpperCase();
  }

  tripTone(statusKey: string): Tone {
    if (statusKey === 'completed') return 'success';
    if (statusKey === 'searching') return 'warning';
    if (statusKey === 'emergency_ended') return 'danger';
    if (LIVE_STATUSES.has(statusKey)) return 'info';
    if (ENDED_STATUSES.has(statusKey)) return 'neutral';
    return 'neutral';
  }

  attentionParams(item: RideAttentionItem): Record<string, string> | null {
    return item.action === 'safety' && item.tripId ? { tripId: item.tripId } : null;
  }

  private kpiView(key: string, kpi: RideKpi | null, period: RideDashboardPeriod) {
    // `unsupported` = the server can't compute this KPI yet (e.g. the commission).
    // `empty` = supported, but nothing to measure in the period (e.g. a cancellation rate with no trips): "—", not "not available yet".
    const unsupported = !kpi || kpi.availability !== 'ok';
    const empty = !unsupported && (kpi!.value === null || kpi!.value === undefined);
    let value = '';
    if (!unsupported && !empty) {
      const n = kpi!.value as number;
      value =
        key === 'cancellation_rate'
          ? `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`
          : key === 'lfeen_commission'
            // TAS-3724: the commission comes in halalas (100 = 1 SAR); the card shows riyals.
            ? (n / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
    }

    let delta: string | null = null;
    let deltaTone: Tone = 'neutral';
    if (!unsupported && !empty && kpi!.change !== null && kpi!.change !== undefined) {
      const c = kpi!.change;
      const sign = c > 0 ? '+' : c < 0 ? '-' : '';
      const abs = Math.abs(c).toLocaleString('en-US', { maximumFractionDigits: 1 });
      delta = kpi!.changeUnit === 'percent' ? `${sign}${abs}%` : `${sign}${abs}`;
      // A falling cancellation rate is good news; for the others, rising is.
      const good = key === 'cancellation_rate' ? c < 0 : c > 0;
      deltaTone = c === 0 ? 'neutral' : good ? 'success' : 'danger';
    }

    // BUG-5196: change=null means there is no base to compare with; say so instead of a bare "vs yesterday".
    // A zero change still has a base, so "0% vs yesterday" stays.
    const compareKey =
      key === 'online_captains' ? 'liveNow' : delta !== null ? COMPARE_KEY[period] : 'noCompareBase';
    const pointsUnit = !unsupported && !empty && kpi!.changeUnit === 'points';
    return { unsupported, empty, value, delta, deltaTone, compareKey, pointsUnit };
  }

  /** "3 minutes", "2 hours", "1 day" since a UTC time; null when unknown. */
  private elapsed(utc: string | null): string | null {
    if (!utc) return null;
    const minutes = Math.max(1, Math.round((Date.now() - new Date(utc).getTime()) / 60000));
    if (minutes < 60) return translatePlural(this.translate, 'd3.ride.dashboard.elapsed.minutes', minutes);
    const hours = Math.round(minutes / 60);
    if (hours < 24) return translatePlural(this.translate, 'd3.ride.dashboard.elapsed.hours', hours);
    return translatePlural(this.translate, 'd3.ride.dashboard.elapsed.days', Math.round(hours / 24));
  }
}
