import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subject, Subscription } from 'rxjs';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import {
  RIDE_PAYMENTS_RULES, RIDE_PAYMENT_PERIODS, RIDE_PAYMENT_PURPOSE_FILTERS, RIDE_PAYMENT_STATUS_FILTERS, RidePayment,
  RidePaymentList, RidePaymentPeriod, RidePaymentPurposeFilter, RidePaymentStatusFilter,
} from '../../interfaces/ride-payments.model';
import { RidePaymentsApi } from '../../services/ride-payments.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError } from '../../utils/ride-money-errors';
import { halalasToRiyals } from '../../utils/ride-money-normalize';
import { isDay, riyadhToday } from '../../utils/ride-trips-normalize';
import { shortRef } from '../../utils/ride-safety-normalize';
import { rideTripTime } from '../trips/ride-trips-format';
import { paymentPeriodRange, paymentText, paymentTone, shortIntent } from './ride-payments-format';

interface ListState {
  status: RidePaymentStatusFilter;
  purpose: RidePaymentPurposeFilter;
  period: RidePaymentPeriod;
  from: string | null;
  to: string | null;
  q: string;
  page: number;
}

/** Filter errors the API answers with: a bad status / purpose / search, or a reversed or too long period. */
const FILTER_ERRORS = new Set(['MONEY_FILTER_INVALID', 'ADMIN_FINANCE_FILTER_INVALID']);

/**
 * TAS-3725 (Figma A-025): Ride's electronic payment links (GET api/admin/ride/payments, RideFinance.View).
 * Status tabs from `counts` (every payment, whatever the filters, so the tabs stay steady); purpose,
 * period (Riyadh days) and a search by intent id (pi_…) or payer name. Every filter lives in the URL
 * (?status, ?purpose, ?period, ?from, ?to, ?q, ?page). A row opens the payment (A-026). Read only.
 */
@Component({
  selector: 'app-ride-payments',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent, AppPluralPipe],
  templateUrl: './ride-payments.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', '../money/ride-money.component.scss', './ride-payments.component.scss'],
})
export class RidePaymentsComponent implements OnInit {
  private api = inject(RidePaymentsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly statuses = RIDE_PAYMENT_STATUS_FILTERS;
  readonly purposes = RIDE_PAYMENT_PURPOSE_FILTERS;
  readonly periods = RIDE_PAYMENT_PERIODS;
  readonly searchMax = RIDE_PAYMENTS_RULES.searchMax;

  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly state = signal<ListState>({ status: 'all', purpose: 'all', period: 'all', from: null, to: null, q: '', page: 1 });
  readonly data = signal<RidePaymentList | null>(null);
  /** A filter the API refused (the list stays as it was, the message sits under the filters). */
  readonly filterError = signal(false);
  readonly today = signal(riyadhToday());
  readonly searchText = signal('');
  readonly fromText = signal('');
  readonly toText = signal('');

  readonly items = computed(() => this.data()?.items ?? []);
  readonly pages = computed(() => {
    const d = this.data();
    return d ? Math.max(1, Math.ceil(d.totalCount / d.pageSize)) : 1;
  });
  readonly filtered = computed(() => {
    const s = this.state();
    return s.status !== 'all' || s.purpose !== 'all' || s.period !== 'all' || !!s.q;
  });

  private sub: Subscription | null = null;
  private search$ = new Subject<string>();

  ngOnInit(): void {
    this.search$.pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef)).subscribe((q) => {
      if (q !== this.state().q) this.navigate({ q: q || null, page: null });
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const next = this.readState(p);
      this.state.set(next);
      this.searchText.set(next.q);
      this.fromText.set(next.from ?? '');
      this.toText.set(next.to ?? '');
      // A custom period waits until both ends are picked.
      if (next.period !== 'custom' || (next.from && next.to)) this.load();
    });
  }

  load(): void {
    const s = this.state();
    this.today.set(riyadhToday());
    const range = s.period === 'custom' ? { from: s.from, to: s.to } : paymentPeriodRange(s.period, this.today());
    this.status.set('loading');
    this.filterError.set(false);
    this.sub?.unsubscribe();
    this.sub = this.api
      .list({ status: s.status, purpose: s.purpose, from: range.from, to: range.to, search: s.q, page: s.page, pageSize: RIDE_PAYMENTS_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
        },
        error: (err) => {
          const e = parseRideMoneyError(err);
          if (e.errorCode && FILTER_ERRORS.has(e.errorCode)) {
            // The page stays; only the message shows (with an empty list on a first load).
            this.filterError.set(true);
            if (!this.data()) this.data.set({ items: [], page: 1, pageSize: RIDE_PAYMENTS_RULES.pageSize, totalCount: 0, hasMore: false, counts: { all: 0, pending: 0, paid: 0, failed: 0, canceled: 0, expired: 0 } });
            this.status.set('ready');
          } else this.status.set(pageStatusOf(e));
        },
      });
  }

  // ── Filters ─────────────────────────────────────────────────────────────────

  setStatus(f: RidePaymentStatusFilter): void {
    if (f !== this.state().status) this.navigate({ status: f === 'all' ? null : f, page: null });
  }

  setPurpose(f: RidePaymentPurposeFilter): void {
    if (f !== this.state().purpose) this.navigate({ purpose: f === 'all' ? null : f, page: null });
  }

  setPeriod(p: RidePaymentPeriod): void {
    if (p === this.state().period) return;
    if (p === 'custom') {
      // Starts as the last 7 days; the admin then moves either end.
      const r = paymentPeriodRange('week', riyadhToday());
      this.navigate({ period: 'custom', from: r.from, to: r.to, page: null });
    } else this.navigate({ period: p === 'all' ? null : p, from: null, to: null, page: null });
  }

  onCustomDate(which: 'from' | 'to', value: string): void {
    (which === 'from' ? this.fromText : this.toText).set(value);
    const from = which === 'from' ? value : this.fromText();
    const to = which === 'to' ? value : this.toText();
    if (isDay(from) && isDay(to) && from <= to) this.navigate({ period: 'custom', from, to, page: null });
  }

  /** A reversed range is held back here (the API would refuse it). */
  readonly customReversed = computed(() => {
    const f = this.fromText();
    const t = this.toText();
    return this.state().period === 'custom' && isDay(f) && isDay(t) && f > t;
  });

  onSearch(value: string): void {
    const v = value.slice(0, this.searchMax);
    this.searchText.set(v);
    this.search$.next(v.trim());
  }

  clearSearch(): void {
    this.searchText.set('');
    this.search$.next('');
  }

  clearFilters(): void {
    this.searchText.set('');
    this.router.navigate([], { relativeTo: this.route, queryParams: {} });
  }

  goPage(n: number): void {
    const page = Math.min(Math.max(1, n), this.pages());
    if (page !== this.state().page) this.navigate({ page: page > 1 ? page : null });
  }

  open(p: RidePayment): void {
    this.router.navigate([p.paymentId], { relativeTo: this.route });
  }

  onRowKey(event: KeyboardEvent, p: RidePayment): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(p);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  count(f: RidePaymentStatusFilter): number {
    return this.data()?.counts[f] ?? 0;
  }

  statusLabel(f: RidePaymentStatusFilter): string {
    return this.t(`d3.ride.payments.statusTabs.${f}`);
  }

  statusText(p: RidePayment): string {
    return paymentText(this.translate, 'status', p.statusKey, p.statusText);
  }

  purposeText(key: string): string {
    return paymentText(this.translate, 'purpose', key);
  }

  tone(key: string): string {
    return paymentTone(key);
  }

  /**
   * The row's subject: the captain (driver_debt), or the rider debt by its number (rider_debt), so it doesn't
   * repeat the purpose column.
   */
  subject(p: RidePayment): string {
    if (p.purposeKey === 'driver_debt') return p.driverName || p.payerName || this.t('d3.ride.payments.captain');
    return p.riderDebtId ? this.t('d3.ride.payments.debtRef', { ref: shortRef(p.riderDebtId) }) : this.t('d3.ride.payments.riderDebt');
  }

  /** Under the subject: the captain's role, or the captain of the rider debt's trip when known. */
  subjectSub(p: RidePayment): string | null {
    if (p.purposeKey === 'driver_debt') return this.t('d3.ride.payments.captain');
    return p.driverName ? this.t('d3.ride.payments.tripCaptain', { name: p.driverName }) : null;
  }

  intent(id: string | null): string {
    return shortIntent(id);
  }

  when(utc: string | null): { day: string; time: string } {
    const t = rideTripTime(this.translate, utc, this.today());
    return { day: t.day || t.time, time: t.day ? t.time : '' };
  }

  sar(h: number | null | undefined): string {
    return halalasToRiyals(h);
  }

  private readState(p: ParamMap): ListState {
    const status = p.get('status') as RidePaymentStatusFilter;
    const purpose = p.get('purpose') as RidePaymentPurposeFilter;
    const period = p.get('period') as RidePaymentPeriod;
    const page = Number(p.get('page'));
    const from = p.get('from');
    const to = p.get('to');
    const custom = period === 'custom' && isDay(from) && isDay(to) && from! <= to!;
    return {
      status: RIDE_PAYMENT_STATUS_FILTERS.includes(status) ? status : 'all',
      purpose: RIDE_PAYMENT_PURPOSE_FILTERS.includes(purpose) ? purpose : 'all',
      period: custom ? 'custom' : RIDE_PAYMENT_PERIODS.includes(period) && period !== 'custom' ? period : 'all',
      from: custom ? from : null,
      to: custom ? to : null,
      q: (p.get('q') ?? '').trim().slice(0, this.searchMax),
      page: Number.isInteger(page) && page > 1 ? page : 1,
    };
  }

  private navigate(params: Record<string, string | number | null>): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge' });
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
