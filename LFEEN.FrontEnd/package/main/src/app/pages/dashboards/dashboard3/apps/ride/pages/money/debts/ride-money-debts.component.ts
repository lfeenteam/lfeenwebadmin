import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import {
  RIDE_MONEY_RULES, RIDE_RIDER_DEBT_DEFAULT_FILTER, RIDE_RIDER_DEBT_FILTERS, RideDebtDecision, RideRiderDebt, RideRiderDebtFilter,
  RideRiderDebtList,
} from '../../../interfaces/ride-money.model';
import { RideMoneyApi, RideRiderDebtWrite } from '../../../services/ride-money.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError, rideMoneyErrorText } from '../../../utils/ride-money-errors';
import { debtPaidPart, riyalsToHalalas } from '../../../utils/ride-money-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { rideTripTime } from '../../trips/ride-trips-format';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { moneyText, riderDebtTone, sar } from '../ride-money-format';

type DebtForm = 'pay' | 'decide' | null;

/**
 * TAS-3709: the riders' debts (GET rider-debts?status=), tabs from `counts`; ?status=, ?page= and the
 * chosen ?debt= in the URL. The chosen debt's details (GET rider-debts/{id}) sit beside the list.
 * With RideFinance.Manage: record a payment (≤ what remains) on an open or disputed debt, and decide
 * a disputed one: uphold, waive (only what remains) or reduce to the full right amount, never below
 * what was paid (BUG-4790: RIDER_DEBT_BELOW_PAID's message shows under the amount).
 */
@Component({
  selector: 'app-ride-money-debts',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-money-debts.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-money.component.scss', './ride-money-debts.component.scss'],
})
export class RideMoneyDebtsComponent implements OnInit {
  private api = inject(RideMoneyApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly filters = RIDE_RIDER_DEBT_FILTERS;
  readonly noteMax = RIDE_MONEY_RULES.noteMax;
  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly filter = signal<RideRiderDebtFilter>(RIDE_RIDER_DEBT_DEFAULT_FILTER);
  readonly pageNo = signal(1);
  readonly data = signal<RideRiderDebtList | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly detail = signal<RideRiderDebt | null>(null);
  readonly detailLoading = signal(false);
  readonly today = signal(riyadhToday());

  readonly canManage = computed(() => hasPermission(this.login.permissions(), 'RideFinance.Manage'));
  readonly items = computed(() => this.data()?.items ?? []);
  readonly pages = computed(() => {
    const d = this.data();
    return d ? Math.max(1, Math.ceil(d.totalCount / d.pageSize)) : 1;
  });
  /** The chosen debt: its details once read, else its list row. */
  readonly selected = computed(() => {
    const id = this.selectedId();
    const d = this.detail();
    if (d && d.debtId === id) return d;
    return this.items().find((x) => x.debtId === id) ?? null;
  });
  readonly paidPart = computed(() => {
    const d = this.selected();
    return d ? debtPaidPart(d) : 0;
  });
  readonly canPay = computed(() => {
    const d = this.selected();
    return !!d && this.canManage() && (d.statusKey === 'open' || d.statusKey === 'disputed') && d.remainingHalalas > 0;
  });
  readonly canDecide = computed(() => !!this.selected() && this.canManage() && this.selected()!.statusKey === 'disputed');

  // ── Forms ───────────────────────────────────────────────────────────────────
  readonly form = signal<DebtForm>(null);
  readonly saving = signal(false);
  readonly amount = signal('');
  readonly reference = signal('');
  readonly decision = signal<RideDebtDecision>('uphold');
  readonly note = signal('');
  readonly amountError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly formError = signal<string | null>(null);

  private sub: Subscription | null = null;
  private detailSub: Subscription | null = null;

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const s = p.get('status') as RideRiderDebtFilter;
      const n = Number(p.get('page'));
      const filter = RIDE_RIDER_DEBT_FILTERS.includes(s) ? s : RIDE_RIDER_DEBT_DEFAULT_FILTER;
      const page = Number.isInteger(n) && n > 1 ? n : 1;
      const listChanged = filter !== this.filter() || page !== this.pageNo() || !this.data();
      this.filter.set(filter);
      this.pageNo.set(page);
      this.selectedId.set(p.get('debt'));
      if (listChanged) this.load();
      else this.loadDetail();
    });
  }

  load(): void {
    this.status.set('loading');
    this.sub?.unsubscribe();
    this.sub = this.api
      .riderDebts(this.filter(), this.pageNo(), RIDE_MONEY_RULES.pageSize)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
          this.today.set(riyadhToday());
          // Nothing chosen (or the chosen one isn't in this list): choose the first.
          if (!this.selectedId() && d.items.length) this.selectedId.set(d.items[0].debtId);
          this.loadDetail();
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  loadDetail(): void {
    const id = this.selectedId();
    this.detailSub?.unsubscribe();
    if (!id) {
      this.detail.set(null);
      return;
    }
    this.detailLoading.set(true);
    this.detailSub = this.api
      .riderDebt(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.detailLoading.set(false);
          this.detail.set(d);
        },
        // The list row stays on screen; the details are a bonus.
        error: () => this.detailLoading.set(false),
      });
  }

  setFilter(f: RideRiderDebtFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: f === RIDE_RIDER_DEBT_DEFAULT_FILTER ? null : f, page: null, debt: null },
      queryParamsHandling: 'merge',
    });
  }

  goPage(n: number): void {
    const page = Math.min(Math.max(1, n), this.pages());
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null, debt: null }, queryParamsHandling: 'merge' });
  }

  choose(d: RideRiderDebt): void {
    if (d.debtId === this.selectedId()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { debt: d.debtId }, queryParamsHandling: 'merge' });
  }

  onRowKey(event: KeyboardEvent, d: RideRiderDebt): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.choose(d);
    }
  }

  openTrip(tripId: string | null): void {
    // /…/d3/ride/money?… → /…/d3/ride/trips/:tripId
    if (tripId) this.router.navigateByUrl(`${this.router.url.split('/money')[0]}/trips/${encodeURIComponent(tripId)}`);
  }

  // ── Payment / decision ──────────────────────────────────────────────────────

  openForm(f: Exclude<DebtForm, null>): void {
    const d = this.selected();
    if (!d) return;
    this.form.set(f);
    this.amount.set(f === 'pay' ? (d.remainingHalalas / 100).toFixed(2) : '');
    this.reference.set('');
    this.decision.set('uphold');
    this.note.set('');
    this.clearErrors();
    // BUG-5222: the dialog's cdkTrapFocus (auto-capture) moves focus to its first field once the
    // dialog is on the page, and gives it back to the opening button when it closes.
  }

  closeForm(): void {
    if (this.saving()) return;
    this.form.set(null);
  }

  /** BUG-5222: Esc closes the form wherever focus is. An Esc a menu or picker already used is left alone. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (this.form() && !e.defaultPrevented) this.closeForm();
  }

  pickDecision(d: RideDebtDecision): void {
    this.decision.set(d);
    this.amountError.set(null);
    this.formError.set(null);
  }

  submitPayment(): void {
    const d = this.selected();
    if (!d || this.saving()) return;
    this.clearErrors();
    const h = riyalsToHalalas(this.amount());
    if (h === null || h <= 0) return this.amountError.set(this.t('d3.ride.money.errors.amountRequired'));
    if (h > d.remainingHalalas) return this.amountError.set(this.t('d3.ride.money.errors.overRemaining', { max: sar(d.remainingHalalas) }));
    this.saving.set(true);
    this.api
      .payRiderDebt(d.debtId, { amountHalalas: h, reference: this.reference().trim() || null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (w) => this.done(w, w.alreadyRecorded ? 'd3.ride.money.alreadyRecorded' : 'd3.ride.money.debts.paid', { amount: sar(h) }),
        error: (err) => this.failed(err),
      });
  }

  submitDecision(): void {
    const d = this.selected();
    if (!d || this.saving()) return;
    this.clearErrors();
    const decision = this.decision();
    const note = this.note().trim();
    let amountHalalas: number | undefined;
    if (decision === 'reduce') {
      const h = riyalsToHalalas(this.amount());
      if (h === null || h <= 0 || h >= d.amountHalalas) this.amountError.set(this.t('d3.ride.money.errors.reduceRange', { max: sar(d.amountHalalas) }));
      else if (h < this.paidPart()) this.amountError.set(this.t('d3.ride.money.errors.belowPaidLocal', { paid: sar(this.paidPart()) }));
      else amountHalalas = h;
    }
    if (!note) this.noteError.set(this.t('d3.ride.money.errors.noteRequired'));
    else if (note.length > this.noteMax) this.noteError.set(this.t('d3.ride.money.errors.noteTooLong', { max: this.noteMax }));
    if (this.amountError() || this.noteError()) return;
    this.saving.set(true);
    this.api
      .decideRiderDebt(d.debtId, { decision, ...(decision === 'reduce' ? { amountHalalas } : {}), note })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (w) => this.done(w, `d3.ride.money.debts.decided.${decision}`),
        error: (err) => this.failed(err),
      });
  }

  private done(w: RideRiderDebtWrite, messageKey: string, params?: Record<string, unknown>): void {
    this.saving.set(false);
    this.form.set(null);
    if (w.debt) this.detail.set(w.debt);
    this.toastr.success(this.t(messageKey, params));
    // Counts and the row's status changed: read the list again (keeps the chosen debt).
    this.sub?.unsubscribe();
    this.sub = this.api
      .riderDebts(this.filter(), this.pageNo(), RIDE_MONEY_RULES.pageSize)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (l) => { this.data.set(l); this.loadDetail(); }, error: () => this.loadDetail() });
  }

  private failed(err: unknown): void {
    this.saving.set(false);
    const e = parseRideMoneyError(err);
    const text = rideMoneyErrorText(this.translate, e);
    if (e.target === 'amount') this.amountError.set(text);
    else if (e.target === 'note') this.noteError.set(text);
    else if (e.target === 'notDisputed') {
      // Someone decided meanwhile: close and show it as it is now.
      this.form.set(null);
      this.toastr.warning(text);
      this.load();
    } else this.formError.set(text);
  }

  private clearErrors(): void {
    this.amountError.set(null);
    this.noteError.set(null);
    this.formError.set(null);
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  filterLabel(f: RideRiderDebtFilter): string {
    return this.t(`d3.ride.money.debts.filters.${f}`);
  }

  count(f: RideRiderDebtFilter): number {
    return this.data()?.counts[f] ?? 0;
  }

  statusText(d: RideRiderDebt): string {
    return moneyText(this.translate, 'debtStatus', d.statusKey, d.statusText);
  }

  reasonText(d: RideRiderDebt): string {
    return moneyText(this.translate, 'debtReason', d.reasonKey, d.reasonText);
  }

  disputeReason(key: string | null): string {
    return moneyText(this.translate, 'disputeReason', key);
  }

  /** BUG-5056: a decision the relay sends without its key (only who, when and the note) reads «decided». */
  decisionText(key: string | null): string {
    return moneyText(this.translate, 'decisionDone', key || 'decided');
  }

  paymentBy(method: string | null, by: string | null): string {
    if (method === 'payment_link' || by === 'lfeen-payments') return this.t('d3.ride.money.paymentLink');
    // BUG-5193: the relay's "system" actor is shown in the page's language, not as the raw word.
    if (by?.trim().toLowerCase() === 'system') return this.t('d3.ride.money.ledger.system');
    return by || '—';
  }

  tone(key: string): string {
    return riderDebtTone(key);
  }

  /** The row's icon by the debt's reason, so its kind reads before its text. */
  reasonIcon(key: string): string {
    return key === 'cancellation_fee' ? 'circle-x' : key === 'trip_fare' ? 'credit-card' : 'cash';
  }

  when(utc: string | null): string {
    if (!utc) return '—';
    const t = rideTripTime(this.translate, utc, this.today());
    return [t.day, t.time].filter(Boolean).join(' ');
  }

  ref(id: string | null): string {
    return shortRef(id);
  }

  paidPercent(d: RideRiderDebt): number {
    return d.amountHalalas > 0 ? Math.min(100, (debtPaidPart(d) / d.amountHalalas) * 100) : 0;
  }

  sar(h: number | null | undefined): string {
    return sar(h);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
