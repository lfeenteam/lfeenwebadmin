import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../services/login/login.service';
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import {
  RIDE_DECLARATION_OUTCOMES, RIDE_DECLARATION_RULES, RideDeclarationOutcome, RideDeclarationPage, RidePaymentDeclaration,
} from '../../interfaces/ride-payment-declarations.model';
import { RidePaymentDeclarationsApi } from '../../services/ride-payment-declarations.service';
import { RideDeclarationError, parseRideDeclarationError } from '../../utils/ride-payment-declarations-errors';
import { shortRef } from '../../utils/ride-safety-normalize';
import { isDay, riyadhToday, shiftDay } from '../../utils/ride-trips-normalize';
import { sar } from '../money/ride-money-format';
import { rideSafetyInitials } from '../safety/ride-safety-format';
import { rideTripTime } from '../trips/ride-trips-format';

type PageStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** The list re-reads itself this often while visible. */
const REFRESH_MS = 60_000;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RideDeclarationsState {
  /** yyyy-MM-dd, or null for no bound. */
  from: string | null;
  to: string | null;
  driverId: string | null;
  outcome: RideDeclarationOutcome | null;
  page: number;
  /** ?trip=: the declaration whose details are open. */
  trip: string | null;
}

/**
 * The page's query (?from=&to=&all=1&driverId=&outcome=&page=&trip=). With no period in the URL the
 * last 30 days show (the captains list's window); ?all=1 lifts the period. A day that isn't a real
 * yyyy-MM-dd, a captain id that isn't a GUID and an unknown outcome are dropped, so a hand-edited
 * link never gets a 400.
 */
export function readDeclarationsState(p: Params, today: string = riyadhToday()): RideDeclarationsState {
  const day = (v: unknown) => (typeof v === 'string' && isDay(v) ? v : null);
  let from = day(p['from']);
  let to = day(p['to']);
  if (!from && !to && p['all'] !== '1') {
    from = shiftDay(today, -(RIDE_DECLARATION_RULES.defaultRangeDays - 1));
    to = today;
  }
  const driverId = typeof p['driverId'] === 'string' && GUID.test(p['driverId']) ? p['driverId'] : null;
  const outcome = (RIDE_DECLARATION_OUTCOMES as readonly string[]).includes(p['outcome']) ? (p['outcome'] as RideDeclarationOutcome) : null;
  const page = Number(p['page']);
  return {
    from,
    to,
    driverId,
    outcome,
    page: Number.isInteger(page) && page > 1 ? page : 1,
    trip: typeof p['trip'] === 'string' && p['trip'].trim() ? p['trip'].trim() : null,
  };
}

/** Days from `from` to `to` inclusive; null when either is missing. */
export function declarationsRangeDays(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The rider's amount minus the captain's, in halalas: > 0 the rider says more, < 0 less. */
export function declarationDifference(d: Pick<RidePaymentDeclaration, 'riderPaidHalalas' | 'captainCollectedHalalas'>): number {
  return d.riderPaidHalalas - d.captainCollectedHalalas;
}

/**
 * TAS-3739: «إقرارات الدفع» (/d3/ride/payment-declarations, RideSupport.View): riders' payment
 * declarations that differ from what the captain said, newest first. Read-only: the period (quick
 * ranges or two days), a captain, and (once TAS-4031's `counts` come) an outcome card. A row opens
 * its details beside the list (?trip=), from where the trip, the captain's ledger and the debt's
 * dispute open. The rider never shows.
 */
@Component({
  selector: 'app-ride-payment-declarations',
  standalone: true,
  imports: [MatMenuModule, TranslateModule, AppPluralPipe, TablerIconsModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-payment-declarations.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-payment-declarations.component.scss'],
})
export class RidePaymentDeclarationsComponent implements OnInit {
  private api = inject(RidePaymentDeclarationsApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly rules = RIDE_DECLARATION_RULES;
  readonly outcomes = RIDE_DECLARATION_OUTCOMES;

  readonly status = signal<PageStatus>('loading');
  readonly state = signal<RideDeclarationsState>(readDeclarationsState({}));
  readonly data = signal<RideDeclarationPage | null>(null);
  readonly refreshing = signal(false);
  readonly filterError = signal<RideDeclarationError | null>(null);
  readonly today = signal(riyadhToday());
  readonly loadedAt = signal<number | null>(null);
  readonly now = signal(Date.now());

  readonly items = computed(() => this.data()?.items ?? []);
  /** TAS-4031: the outcome cards and their filter only once the answer carries `counts`. */
  readonly counts = computed(() => this.data()?.counts ?? null);
  /**
   * Every declaration in the period (and captain), whatever outcome is chosen: `counts` ignore `outcome`,
   * while `totalCount` follows it (0 under an empty outcome). Null without `counts`.
   */
  readonly countsTotal = computed(() => {
    const c = this.counts();
    return c ? c.disputeOpened + c.riderPaidMore + c.riderPaidLess : null;
  });
  /** The captain's ledger and the debts live in the money box (RideFinance.View). */
  readonly canOpenMoney = computed(() => hasPermission(this.login.permissions(), 'RideFinance.View'));
  readonly selected = computed(() => {
    const trip = this.state().trip;
    return trip ? this.items().find((d) => d.tripId === trip) ?? null : null;
  });
  /** The quick range the period matches (days ending today), 'all' with no period, else null (two chosen days). */
  readonly activeRange = computed<number | 'all' | null>(() => {
    const s = this.state();
    if (!s.from && !s.to) return 'all';
    if (s.to !== this.today() || !s.from) return null;
    const days = declarationsRangeDays(s.from, s.to);
    return days !== null && (RIDE_DECLARATION_RULES.quickRanges as readonly number[]).includes(days) ? days : null;
  });
  readonly hasFilters = computed(() => {
    const s = this.state();
    return !!(s.driverId || s.outcome) || this.activeRange() !== RIDE_DECLARATION_RULES.defaultRangeDays;
  });
  /** The captain the list is narrowed to, named from a row when the page shows one. */
  readonly captainName = computed(() => {
    const id = this.state().driverId;
    return id ? this.items().find((r) => r.driverId === id)?.driverName ?? null : null;
  });
  readonly updatedMinutes = computed(() => {
    const at = this.loadedAt();
    return at === null ? null : Math.max(0, Math.floor((this.now() - at) / 60_000));
  });

  private loadSub: Subscription | null = null;

  constructor() {
    const refresh = setInterval(() => this.autoRefresh(), REFRESH_MS);
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => {
      clearInterval(refresh);
      clearInterval(tick);
    });
  }

  ngOnInit(): void {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const prev = this.state();
      const next = readDeclarationsState(p, this.today());
      this.state.set(next);
      // Opening or closing a row's details doesn't read the list again.
      const onlyTrip = this.data() !== null && prev.from === next.from && prev.to === next.to && prev.driverId === next.driverId
        && prev.outcome === next.outcome && prev.page === next.page;
      if (!onlyTrip) this.load();
    });
  }

  load(silent = false): void {
    const s = this.state();
    // The API's own rules, checked first so a wrong period never leaves the page.
    const days = declarationsRangeDays(s.from, s.to);
    if (days !== null && (days < 1 || days > RIDE_DECLARATION_RULES.maxRangeDays)) {
      this.loadSub?.unsubscribe();
      this.refreshing.set(false);
      this.filterError.set({
        target: 'filter', messageKey: days < 1 ? 'd3.ride.declarations.errors.order' : 'd3.ride.declarations.errors.range',
        apiMessage: null, errorCode: null, status: 0,
      });
      this.data.set(null);
      this.status.set('ready');
      return;
    }

    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .list({ from: s.from, to: s.to, driverId: s.driverId, outcome: s.outcome, pageNumber: s.page, pageSize: RIDE_DECLARATION_RULES.pageSize })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.refreshing.set(false);
          this.filterError.set(null);
          this.data.set(page);
          this.status.set('ready');
          this.today.set(riyadhToday());
          this.loadedAt.set(Date.now());
          this.now.set(Date.now());
          // An older API ignores `outcome`: without `counts` the filter isn't offered, so drop it.
          if (s.outcome && !page.counts) return void this.patch({ outcome: null });
          if (!page.items.length && s.page > 1) this.goPage(s.page - 1);
        },
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideDeclarationError(err);
          if (e.target === 'filter') {
            this.filterError.set(e);
            this.data.set(null);
            this.status.set('ready');
            return;
          }
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  // ── Filters (all in the URL) ────────────────────────────────────────────────

  setRange(days: number | 'all'): void {
    if (days === 'all') return this.patch({ from: null, to: null, all: '1' });
    const today = this.today();
    // The default period is the URL without a period.
    if (days === RIDE_DECLARATION_RULES.defaultRangeDays) return this.patch({ from: null, to: null, all: null });
    this.patch({ from: shiftDay(today, -(days - 1)), to: today, all: null });
  }

  setFrom(value: string): void {
    const s = this.state();
    this.patch({ from: isDay(value) ? value : null, to: s.to, all: isDay(value) || s.to ? null : '1' });
  }

  setTo(value: string): void {
    const s = this.state();
    this.patch({ from: s.from, to: isDay(value) ? value : null, all: isDay(value) || s.from ? null : '1' });
  }

  setOutcome(outcome: RideDeclarationOutcome | null): void {
    if (!this.counts()) return;
    this.patch({ outcome: outcome === this.state().outcome ? null : outcome });
  }

  filterByCaptain(d: RidePaymentDeclaration): void {
    if (d.driverId) this.patch({ driverId: d.driverId });
  }

  clearCaptain(): void {
    this.patch({ driverId: null });
  }

  clearFilters(): void {
    this.patch({ from: null, to: null, all: null, driverId: null, outcome: null });
  }

  goPage(n: number): void {
    const pages = this.data()?.totalPages ?? 1;
    const page = Math.min(Math.max(1, n), pages);
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null, trip: null }, queryParamsHandling: 'merge' });
  }

  // ── The details beside the list ─────────────────────────────────────────────

  open(d: RidePaymentDeclaration): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { trip: d.tripId }, queryParamsHandling: 'merge' });
  }

  close(): void {
    if (!this.state().trip) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { trip: null }, queryParamsHandling: 'merge' });
  }

  onRowKey(event: KeyboardEvent, d: RidePaymentDeclaration): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(d);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.selected()) this.close();
  }

  openTrip(d: RidePaymentDeclaration, event?: Event): void {
    event?.stopPropagation();
    this.router.navigate(['../trips', d.tripId], { relativeTo: this.route });
  }

  openLedger(d: RidePaymentDeclaration, event?: Event): void {
    event?.stopPropagation();
    if (d.driverId && this.canOpenMoney()) {
      this.router.navigate(['../money/captains', d.driverId], { relativeTo: this.route, state: { driverName: d.driverName ?? '' } });
    }
  }

  /** TAS-4031: the dispute itself when the answer carries `debtId`; else the disputed debts. */
  openDebt(d: RidePaymentDeclaration): void {
    if (!this.canOpenMoney()) return;
    const queryParams = d.debtId ? { tab: 'debts', status: 'all', debt: d.debtId } : { tab: 'debts', status: 'disputed' };
    this.router.navigate(['../money'], { relativeTo: this.route, queryParams });
  }

  private patch(params: Params): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { ...params, page: null, trip: null }, queryParamsHandling: 'merge' });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  isKnown(outcome: string | null): outcome is RideDeclarationOutcome {
    return !!outcome && (RIDE_DECLARATION_OUTCOMES as readonly string[]).includes(outcome);
  }

  outcomeLabel(outcome: string | null): string {
    if (!outcome) return '—';
    return this.isKnown(outcome) ? this.translate.instant(`d3.ride.declarations.outcomes.${outcome}.label`) : outcome;
  }

  outcomeTone(outcome: string | null): string {
    return outcome === 'dispute_opened' ? 'is-bad' : outcome === 'rider_paid_more' ? 'is-violet' : outcome === 'rider_paid_less' ? 'is-warn' : 'is-info';
  }

  countOf(outcome: RideDeclarationOutcome): number {
    const c = this.counts();
    if (!c) return 0;
    return outcome === 'dispute_opened' ? c.disputeOpened : outcome === 'rider_paid_more' ? c.riderPaidMore : c.riderPaidLess;
  }

  /** The card's share bar, of every declaration in the period. */
  shareOf(outcome: RideDeclarationOutcome): number {
    const total = this.countsTotal();
    return total ? Math.round((this.countOf(outcome) / total) * 100) : 0;
  }

  difference(d: RidePaymentDeclaration): number {
    return declarationDifference(d);
  }

  /** A bar's width (%) against the larger of the two amounts, so both bars share one scale. */
  barWidth(d: RidePaymentDeclaration, which: 'captain' | 'rider'): number {
    const max = Math.max(d.captainCollectedHalalas, d.riderPaidHalalas);
    if (!max) return 0;
    return Math.round(((which === 'captain' ? d.captainCollectedHalalas : d.riderPaidHalalas) / max) * 100);
  }

  sar(h: number): string {
    return sar(h);
  }

  ref(id: string | null): string {
    return shortRef(id);
  }

  initials(name: string | null): string {
    return rideSafetyInitials(name);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  /** A yyyy-MM-dd day as the other Ride filters show it ("22 ديسمبر 2026"). */
  dayLabel(day: string): string {
    const lang = this.isEnglish() ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  isEnglish(): boolean {
    return this.translate.currentLang === 'en';
  }

  errorText(e: RideDeclarationError): string {
    return e.apiMessage ?? this.translate.instant(e.messageKey, { max: RIDE_DECLARATION_RULES.maxRangeDays });
  }

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing() || this.filterError()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }
}
