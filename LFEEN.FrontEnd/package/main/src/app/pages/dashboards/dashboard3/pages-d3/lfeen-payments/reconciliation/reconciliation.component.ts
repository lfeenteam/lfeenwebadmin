import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatAppDate, formatAppNumber } from 'src/app/utils/locale-format.util';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import { LpRiyalComponent } from '../lp-riyal/lp-riyal.component';
import { MatMenuModule } from '@angular/material/menu';
import { SingleDateCalendarComponent } from '../../all-bookings/components/single-date-calendar/single-date-calendar.component';
import {
  LFEEN_PAY_ERRORS, LP_MIN_DAY, RECON_PENDING_KEYS, Reconciliation, SWEEP_KEYS, SweepResult, isModuleOff, isReconDay, isUncertainWrite,
  lfeenAbilities, lpDate, lpErrorCode, lpErrorKey, lpRiyals, reconCurrentChecks, reconCurrentHealthy, reconDayChecks, reconDayHealthy,
  reconDayMovements, reconDayUnbalanced, reconPendingTotal, riyadhToday, shiftIsoDate,
} from '../lfeen-payments.model';
import { lpFocusAfterRender } from '../lp-focus';

/** The ledger accounts the contract names; any other comes back under its own name. */
const KNOWN_LEDGERS = ['GatewayClearing', 'MerchantPayable', 'GatewayFees'];

/**
 * TAS-3055 — daily reconciliation (contract §6): pick a Riyadh day and see whether the books
 * balance, the day's amounts, unbalanced entries and pending work. «تشغيل المراجعة الآن» runs
 * the sweep that otherwise runs every minute — LfeenPayments.Operations only.
 */
@Component({
  selector: 'app-lp-reconciliation',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpRiyalComponent, MatMenuModule, SingleDateCalendarComponent],
  templateUrl: './reconciliation.component.html',
  styleUrl: './reconciliation.component.scss',
})
export class LpReconciliationComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  constructor() {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
  }

  readonly pendingKeys = RECON_PENDING_KEYS;
  readonly sweepKeys = SWEEP_KEYS;
  /** BUG-4030: the earliest day the API accepts — the calendar and «previous day» stop here. */
  readonly minDay = LP_MIN_DAY;

  /** Read on every use (BUG-3957): a page left open past midnight in Riyadh must reach the new day. */
  get today(): string {
    return riyadhToday();
  }

  date = riyadhToday();
  data: Reconciliation | null = null;
  /** When the current data arrived — the «as of» time if the API sends no `asOfUtc`. */
  private loadedAt: string | null = null;
  loading = false;
  loadError: 'error' | 'forbidden' | 'off' | 'date' | null = null;
  private loadSub?: Subscription;

  /** Ledger card: the chosen day's movement, or the balances as of now (BUG-3930). */
  ledgerView: 'day' | 'now' = 'day';

  sweeping = false;
  sweepResult: SweepResult | null = null;
  sweepError: string | null = null;

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const d = q.get('date');
      // BUG-4030: a day outside what the API accepts (future, or before 2000) falls back to today, like a bad format.
      const next = isReconDay(d, this.today) ? d : this.today;
      // …and the bad value leaves the link, so a refresh or a shared link doesn't carry it.
      if (d != null && next !== d) {
        this.router.navigate([], { relativeTo: this.route, queryParams: { date: null }, queryParamsHandling: 'merge', replaceUrl: true });
      }
      if (next === this.date && (this.data || this.loading)) return;
      this.date = next;
      this.load();
    });
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get canRun(): boolean {
    return lfeenAbilities(this.login.permissions()).operations;
  }

  get isToday(): boolean {
    return this.date === this.today;
  }

  get isMinDay(): boolean {
    return this.date <= LP_MIN_DAY;
  }

  /** BUG-4030: the «date not valid» state's way out — back to today (a retry would send the same day again). */
  goToday(): void {
    if (this.date === this.today) {
      this.load();
      return;
    }
    this.setDate(this.today);
  }

  get dayLabel(): string {
    return formatAppDate(`${this.date}T12:00:00Z`, this.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  setDate(value: string): void {
    if (!isReconDay(value, this.today) || value === this.date) return;
    this.date = value;
    this.router.navigate([], { relativeTo: this.route, queryParams: { date: value === this.today ? null : value }, replaceUrl: true });
    this.load();
  }

  shift(days: number): void {
    this.setDate(shiftIsoDate(this.date, days));
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.reconciliation(this.date).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        this.data = r;
        this.loadedAt = new Date().toISOString();
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.data = null;
        this.loadError = isModuleOff(err) ? 'off'
          : isForbiddenError(err) ? 'forbidden'
          : lpErrorCode(err) === LFEEN_PAY_ERRORS.dateInvalid ? 'date'
          : 'error';
      },
    });
  }

  runSweep(): void {
    if (this.sweeping || !this.canRun) return;
    this.sweeping = true;
    this.sweepError = null;
    this.sweepResult = null;
    this.service.sweep().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        this.sweeping = false;
        this.sweepResult = r ?? {};
        this.load();
        this.focusSweep();
      },
      error: err => {
        this.sweeping = false;
        if (isUncertainWrite(err)) {
          this.sweepError = this.translate.instant('d3.lfeenPayments.recon.sweepUncertain');
        } else {
          const key = lpErrorKey(err, 'recon');
          this.sweepError = key ? this.translate.instant(key)
            : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
        }
        this.focusSweep();
      },
    });
  }

  /**
   * BUG-3750 — «تشغيل المراجعة الآن» stays focusable while the sweep runs (aria-disabled; runSweep()
   * ignores presses), and once it ends focus goes back to it if it was lost, so the keyboard user
   * isn't left on <body>. The result / error banner (role status / alert) is announced on its own.
   */
  private focusSweep(): void {
    lpFocusAfterRender({
      cdr: this.cdr,
      alive: () => !this.destroyed,
      target: () => this.host.nativeElement.querySelector<HTMLElement>('[data-sweep]'),
    });
  }

  // ===== Display =====

  riyals(h: number | null | undefined): string {
    return lpRiyals(h, this.lang);
  }

  num(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.lang);
  }

  time(v: string | null | undefined): string {
    return lpDate(v, this.lang, true);
  }

  count(key: typeof RECON_PENDING_KEYS[number]): number {
    return Number(this.data?.[key] ?? 0) || 0;
  }

  get pendingTotal(): number {
    return reconPendingTotal(this.data);
  }

  // ===== BUG-3930: the chosen day vs the state as of now =====
  // Balances, the all-time unbalanced list and the pending counters are the same on every day,
  // so they never decide the day's verdict and are labelled «الوضع الحالي».

  /** The day's movement per account; null on an older API that only sends the balances. */
  get dayMovements(): Record<string, number> | null {
    return reconDayMovements(this.data);
  }

  /** What the ledger card shows: the day's movement when the API sends it, else the balances as of now. */
  get ledgerMode(): 'day' | 'now' {
    return this.dayMovements ? this.ledgerView : 'now';
  }

  get ledgers(): { key: string; label: string; amount: number }[] {
    const source = this.ledgerMode === 'day' ? this.dayMovements : this.data?.ledgerBalances;
    return this.ledgerRows(source);
  }

  get ledgerTotal(): number {
    return this.ledgers.reduce((s, l) => s + l.amount, 0);
  }

  /** Sum of the balances as of now, whatever the card shows. */
  get balanceTotal(): number {
    return this.ledgerRows(this.data?.ledgerBalances).reduce((s, l) => s + l.amount, 0);
  }

  private ledgerRows(source: Record<string, number> | null | undefined): { key: string; label: string; amount: number }[] {
    return Object.entries(source ?? {}).map(([key, amount]) => ({
      key,
      label: KNOWN_LEDGERS.includes(key) ? this.translate.instant(`d3.lfeenPayments.recon.ledger.${key}`) : key,
      amount: Number(amount) || 0,
    }));
  }

  get missingMovements(): string[] {
    return (this.data?.succeededIntentsWithoutMovement ?? []).map(v => this.itemLabel(v));
  }

  /** Unbalanced groups of the chosen day (the all-time list on an older API). */
  get unbalanced(): string[] {
    return reconDayUnbalanced(this.data).map(v => this.itemLabel(v));
  }

  get dayHealthy(): boolean {
    return reconDayHealthy(this.data);
  }

  get currentHealthy(): boolean {
    return reconCurrentHealthy(this.data);
  }

  get currentChecks(): { key: string; ok: boolean }[] {
    return reconCurrentChecks(this.data);
  }

  /** «as of» time of the balances and counters — the API's, else the time the page loaded them. */
  get asOf(): string {
    return this.time(this.data?.asOfUtc || this.loadedAt);
  }

  /** The net tile: the day's movement net when the API sends it, else the balances' net as of now. */
  get netTile(): { amount: number; scope: 'day' | 'now' } {
    const day = this.dayMovements;
    return day
      ? { amount: this.ledgerRows(day).reduce((s, l) => s + l.amount, 0), scope: 'day' }
      : { amount: this.balanceTotal, scope: 'now' };
  }

  /** The lists hold ids (pi_…) or small objects — show something readable either way. */
  private itemLabel(v: unknown): string {
    if (v == null) return '—';
    if (typeof v === 'string' || typeof v === 'number') return String(v);
    const o = v as Record<string, unknown>;
    const id = o['publicId'] ?? o['intentId'] ?? o['groupId'] ?? o['id'];
    const sum = o['sum'] ?? o['total'] ?? o['amount'];
    // A plain-text list line: the amount goes without a sign (the riyal symbol is an icon, and few fonts draw U+20C1).
    const parts = [id != null ? String(id) : null, typeof sum === 'number' ? this.riyals(sum) : null]
      .filter(Boolean);
    return parts.length ? parts.join(' · ') : JSON.stringify(v);
  }

  // ===== Redesign (TAS-3055 mock «التسوية اليومية») =====

  get yesterday(): string {
    return shiftIsoDate(this.today, -1);
  }

  /** The day's checks behind the verdict (BUG-3930: no balances, no pending work). */
  get checks(): { key: string; ok: boolean }[] {
    return reconDayChecks(this.data);
  }

  /** The ledger card's pill: the shown amounts sum to zero (and, for the day, no unbalanced group). */
  get balanced(): boolean {
    if (this.ledgerTotal !== 0) return false;
    return this.ledgerMode === 'day' ? this.unbalanced.length === 0 : (this.data?.unbalancedLedgerGroups ?? []).length === 0;
  }

  /** Bar length per account, against the largest balance. */
  barWidth(amount: number): number {
    const max = Math.max(0, ...this.ledgers.map(l => Math.abs(l.amount)));
    return max ? Math.max(2, Math.round((Math.abs(amount) / max) * 1000) / 10) : 0;
  }

  readonly pendingGroups: { key: string; items: typeof RECON_PENDING_KEYS[number][] }[] = [
    { key: 'refunds', items: ['refundsPending', 'refundsPendingOverAnHour', 'lateRefundsPending', 'lateRefundsFailed'] },
    { key: 'eventsIntents', items: ['eventsPendingOverAnHour', 'eventsDeadLettered', 'intentsOpenPastTheirTime'] },
  ];

  sweepValue(key: string): number {
    return Number(this.sweepResult?.[key as keyof SweepResult] ?? 0) || 0;
  }
}
