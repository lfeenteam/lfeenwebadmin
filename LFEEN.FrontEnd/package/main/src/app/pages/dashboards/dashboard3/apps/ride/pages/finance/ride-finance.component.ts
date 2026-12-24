import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subject, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import { RIDE_FINANCE_PERIODS, RideFinanceDashboard, RideFinancePeriod, RideFinanceQuery } from '../../interfaces/ride-finance.model';
import { RIDE_FINANCE_LOCAL_DATA, RideFinanceApi } from '../../services/ride-finance.service';
import { RideFinanceError, parseRideFinanceError } from '../../utils/ride-finance-errors';
import { financeFigures, isFinancePeriod, moneyHolder, percentOf, percentText, sar } from '../../utils/ride-finance-normalize';
import { isDay, riyadhToday, shiftDay } from '../../utils/ride-trips-normalize';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';

interface Arc { key: string; dash: string; offset: number; title: string }

/** Donut / ring geometry (SVG units). */
const DONUT_R = 62;
const RING_R = 50;
const ARC_GAP = 2;

/**
 * TAS-3724 (design A-024): Lfeen Ride's finance overview. One headline (Lfeen's commission, its only
 * revenue) with where the fare went, what needs attention, the split by payment method and the
 * payment links of the period, then the captains' ledgers and the riders' debts as of now. Read only
 * (RideFinance.View); the period (and a custom range) lives in the URL.
 */
@Component({
  selector: 'app-ride-finance',
  standalone: true,
  imports: [RouterLink, MatMenuModule, TranslateModule, TablerIconsModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-finance.component.html',
  styleUrl: './ride-finance.component.scss',
})
export class RideFinanceComponent {
  private api = inject(RideFinanceApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly localData = RIDE_FINANCE_LOCAL_DATA;
  readonly periods = RIDE_FINANCE_PERIODS;
  readonly sar = sar;
  readonly percentText = percentText;

  readonly query = signal<RideFinanceQuery>({ period: 'today' });
  readonly status = signal<PageStatus>('loading');
  readonly data = signal<RideFinanceDashboard | null>(null);
  readonly error = signal<RideFinanceError | null>(null);
  /** A custom range picked but not sent yet (only one end chosen). */
  readonly fromText = signal('');
  readonly toText = signal('');
  readonly today = signal(riyadhToday());

  private load$ = new Subject<RideFinanceQuery>();

  readonly figures = computed(() => {
    const d = this.data();
    return d ? financeFigures(d) : null;
  });

  readonly isEmpty = computed(() => (this.data()?.money.completedTrips ?? 0) === 0);

  /** Fare split for the headline bar: captains' net, Lfeen's commission, VAT. */
  readonly composition = computed(() => {
    const d = this.data();
    if (!d) return [];
    const m = d.money;
    return [
      { key: 'driverNet', halalas: m.driverNetHalalas, share: percentOf(m.driverNetHalalas, m.fareHalalas) },
      { key: 'commission', halalas: m.commissionHalalas, share: percentOf(m.commissionHalalas, m.fareHalalas) },
      { key: 'vat', halalas: m.vatHalalas, share: percentOf(m.vatHalalas, m.fareHalalas) },
    ];
  });

  readonly methods = computed(() => {
    const d = this.data();
    if (!d) return [];
    return d.byPaymentMethod.map((x) => ({
      ...x,
      share: percentOf(x.fareHalalas, d.money.fareHalalas),
      holder: moneyHolder(x.paymentMethodKey),
    }));
  });

  readonly donut = computed(() => this.arcs(this.methods().map((x) => ({
    key: x.paymentMethodKey,
    value: x.fareHalalas,
    title: `${this.methodName(x.paymentMethodKey)} · ${percentText(x.share)} · ${sar(x.fareHalalas)}`,
  })), DONUT_R));

  readonly paymentRows = computed(() => {
    const ep = this.data()?.electronicPayments;
    if (!ep) return [];
    return [
      { key: 'paid', icon: 'check', amount: ep.paidHalalas, count: ep.paidCount },
      { key: 'pending', icon: 'clock', amount: ep.pendingHalalas, count: ep.pendingCount },
      { key: 'failed', icon: 'x', amount: ep.failedHalalas, count: ep.failedCount },
    ];
  });

  readonly ring = computed(() => this.arcs(this.paymentRows().map((r) => ({
    key: r.key,
    value: r.count,
    title: `${this.translate.instant('d3.ride.finance.payments.' + r.key)} · ${r.count}`,
  })), RING_R));

  /** Each side of the ledger chart as a share of the larger side (the two bars share one scale). */
  readonly ledgerBars = computed(() => {
    const l = this.data()?.ledger;
    if (!l) return { by: 0, to: 0 };
    const max = Math.max(l.owedByDriversHalalas, l.owedToDriversHalalas);
    return max > 0 ? { by: (l.owedByDriversHalalas / max) * 100, to: (l.owedToDriversHalalas / max) * 100 } : { by: 0, to: 0 };
  });

  /** The ledgers' net position, unsigned, and which way it goes. */
  readonly ledgerNet = computed(() => {
    const net = this.figures()?.ledgerNetHalalas ?? 0;
    return { abs: Math.abs(net), key: net > 0 ? 'lfeenOwes' : net < 0 ? 'driversOwe' : 'balanced' };
  });

  readonly debtBars = computed(() => {
    const debts = this.data()?.riderDebts;
    if (!debts) return [];
    const max = Math.max(0, ...debts.byReason.map((r) => r.amountHalalas));
    return debts.byReason.map((r) => ({ ...r, width: max > 0 ? (r.amountHalalas / max) * 100 : 0, share: percentOf(r.amountHalalas, debts.openAmountHalalas) }));
  });

  readonly rangeText = computed(() => {
    const d = this.data();
    const q = this.query();
    if (q.period === 'custom' && q.from && q.to) return `${this.dayLabel(q.from)} – ${this.dayLabel(q.to)}`;
    if (!d) return '';
    if (q.period === 'today') {
      const until = d.toUtc ? this.timeLabel(d.toUtc) : '';
      return this.translate.instant('d3.ride.finance.range.today', { time: until });
    }
    // The relay's own window (fromUtc / toUtc) as Riyadh days; else the last 7 / 30 days to today.
    const to = d.toUtc ? riyadhToday(new Date(d.toUtc)) : this.today();
    const from = d.fromUtc ? riyadhToday(new Date(d.fromUtc)) : shiftDay(to, -((q.period === 'week' ? 7 : 30) - 1));
    return from === to ? this.dayLabel(to) : `${this.dayLabel(from)} – ${this.dayLabel(to)}`;
  });

  readonly generatedText = computed(() => {
    const at = this.data()?.generatedAtUtc;
    return at ? this.translate.instant('d3.ride.finance.generatedAt', { time: this.timeLabel(at) }) : '';
  });

  constructor() {
    this.load$
      .pipe(
        switchMap((query) => {
          this.status.set('loading');
          this.error.set(null);
          return this.api.dashboard(query).pipe(
            map((data) => ({ data, error: null as RideFinanceError | null })),
            catchError((err) => of({ data: null, error: parseRideFinanceError(err) }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ data, error }) => {
        if (data) {
          this.data.set(data);
          this.status.set('ready');
          return;
        }
        this.error.set(error);
        if (error?.target === 'unavailable' || error?.target === 'forbidden') {
          this.data.set(null);
          this.status.set(error.target);
        } else if (error?.target === 'filter' && this.data()) {
          // A refused range keeps the last figures on screen, with the message by the range.
          this.status.set('ready');
        } else {
          this.status.set('error');
        }
      });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const query = this.readQuery(params);
      this.query.set(query);
      this.fromText.set(query.from ?? '');
      this.toText.set(query.to ?? '');
      // A custom period waits until both ends are picked.
      if (query.period !== 'custom' || (query.from && query.to)) this.load$.next(query);
      else this.status.set(this.data() ? 'ready' : 'loading');
    });
  }

  setPeriod(period: RideFinancePeriod): void {
    if (period === this.query().period) return;
    if (period === 'custom') {
      // Start on the last 7 days; the admin then moves either end.
      const to = this.today();
      this.navigate({ period, from: shiftDay(to, -6), to });
      return;
    }
    this.navigate({ period });
  }

  onCustomDate(which: 'from' | 'to', value: string): void {
    (which === 'from' ? this.fromText : this.toText).set(value);
    const from = which === 'from' ? value : this.fromText();
    const to = which === 'to' ? value : this.toText();
    if (isDay(from) && isDay(to) && from <= to) this.navigate({ period: 'custom', from, to });
  }

  retry(): void {
    this.load$.next(this.query());
  }

  methodName(key: string): string {
    const k = `d3.ride.finance.methods.${key}`;
    const t = this.translate.instant(k);
    return t === k ? key : t;
  }

  reasonName(key: string): string {
    const k = `d3.ride.finance.debts.reasons.${key}.name`;
    const t = this.translate.instant(k);
    return t === k ? key : t;
  }

  reasonHint(key: string): string {
    const k = `d3.ride.finance.debts.reasons.${key}.hint`;
    const t = this.translate.instant(k);
    return t === k ? '' : t;
  }

  dayLabel(day: string): string {
    return new Intl.DateTimeFormat(this.locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private readQuery(params: ParamMap): RideFinanceQuery {
    const p = params.get('period');
    const period: RideFinancePeriod = isFinancePeriod(p) ? p : 'today';
    if (period !== 'custom') return { period };
    const from = params.get('from');
    const to = params.get('to');
    return { period, from: isDay(from) ? from : null, to: isDay(to) ? to : null };
  }

  private navigate(query: RideFinanceQuery): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        period: query.period === 'today' ? null : query.period,
        from: query.period === 'custom' ? query.from : null,
        to: query.period === 'custom' ? query.to : null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Arcs of a donut: each part's length on the circle, minus a small gap between parts. */
  private arcs(parts: { key: string; value: number; title: string }[], r: number): Arc[] {
    const total = parts.reduce((a, p) => a + p.value, 0);
    if (!(total > 0)) return [];
    const c = 2 * Math.PI * r;
    const gap = parts.filter((p) => p.value > 0).length > 1 ? ARC_GAP : 0;
    let start = 0;
    return parts.map((p) => {
      const len = Math.max(0, (p.value / total) * c - gap);
      const arc = { key: p.key, dash: `${len} ${c - len}`, offset: -start, title: p.title };
      start += (p.value / total) * c;
      return arc;
    });
  }

  private locale(): string {
    return this.isEnglish() ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
  }

  private timeLabel(utc: string): string {
    return new Intl.DateTimeFormat(this.locale(), { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Riyadh' }).format(new Date(utc));
  }
}
