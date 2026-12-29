import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, ElementRef, HostListener, Injector, OnInit, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../../services/login/login.service';
import { RIDE_MONEY_RULES, RideDriverLedger, RideLedgerEntry } from '../../../interfaces/ride-money.model';
import { RideMoneyApi } from '../../../services/ride-money.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError, rideMoneyErrorText } from '../../../utils/ride-money-errors';
import { newRequestId, riyalsToHalalas } from '../../../utils/ride-money-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../safety/ride-safety-format';
import { driverDebtTone, ledgerKindLook, moneyText, sar } from '../ride-money-format';

type LedgerForm = 'payment' | 'adjustment' | null;
type TickRow = 0 | 1;
type TickBox = { left: number; right: number };

/**
 * BUG-5057: which line each limits-bar label sits on. Labels are placed in the order given; each one
 * takes the first line unless it overlaps (or comes closer than `gap` px to) a label already on that
 * line, then it goes to the second. A label with no width (not rendered) stays on the first line.
 * Only the horizontal extent counts, so moving a label down never changes the answer.
 */
export function ledgerTickRows(boxes: TickBox[], gap = 8): TickRow[] {
  const placed: (TickBox & { row: TickRow })[] = [];
  return boxes.map((b) => {
    if (!(b.right > b.left)) return 0;
    const clash = placed.some((p) => p.row === 0 && b.left < p.right + gap && p.left < b.right + gap);
    const row: TickRow = clash ? 1 : 0;
    placed.push({ ...b, row });
    return row;
  });
}

/**
 * TAS-3709 (A-031): one captain's ledger (/d3/ride/money/captains/:driverId): the debt (balance,
 * status, limits, block dates) and the entries, newest first, paged. Entries are never edited or
 * deleted. With RideFinance.Manage: record the captain's payment (reference and note optional) or an
 * adjustment (± never zero, note required). Each form gets a new requestId when it opens and sends
 * the same one on a retry (BUG-4718); `alreadyRecorded: true` says nothing new was added.
 * A write answers with the ledger after it, so the page shows that without another request.
 */
@Component({
  selector: 'app-ride-driver-ledger',
  standalone: true,
  imports: [A11yModule, TranslateModule, AppPluralPipe, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-driver-ledger.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-money.component.scss', './ride-driver-ledger.component.scss'],
})
export class RideDriverLedgerComponent implements OnInit {
  private api = inject(RideMoneyApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly noteMax = RIDE_MONEY_RULES.noteMax;
  readonly driverId = signal('');
  /** The name the list row passed on navigating (shown before the ledger answers). */
  private readonly navName = signal<string>((this.router.getCurrentNavigation()?.extras.state?.['driverName'] as string) ?? history.state?.driverName ?? '');
  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly data = signal<RideDriverLedger | null>(null);
  /** BUG-5056: the ledger's own `driverName`, so a link opened directly shows the name too. */
  readonly driverName = computed(() => this.data()?.driverName || this.navName());
  readonly pageNo = signal(1);
  readonly today = signal(riyadhToday());
  /** The entry the last write added (highlighted once). */
  readonly freshId = signal<string | null>(null);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), 'RideFinance.Manage'));
  readonly debt = computed(() => this.data()?.debt ?? null);
  readonly entries = computed(() => this.data()?.entries.items ?? []);
  readonly pages = computed(() => {
    const e = this.data()?.entries;
    return e ? Math.max(1, Math.ceil(e.totalCount / e.pageSize)) : 1;
  });
  /** Where the captain stands on the limits bar (0 … second limit). */
  readonly scale = computed(() => {
    const d = this.debt();
    if (!d || d.secondLimitHalalas <= 0) return null;
    const pc = (v: number) => Math.min(100, Math.max(0, (v / d.secondLimitHalalas) * 100));
    return { owes: pc(d.owesHalalas), warn: pc(d.warningFromHalalas), first: pc(d.firstLimitHalalas) };
  });
  /** BUG-5057: line of each bar label in DOM order (warning, cash paused, online blocked). */
  readonly tickRows = signal<TickRow[]>([0, 0, 0]);
  private readonly ticks = viewChild<ElementRef<HTMLElement>>('ticks');
  private injector = inject(Injector);

  constructor() {
    // Measure the labels after they render, again when the limits move, and whenever the bar or a
    // label changes size (screen width, language). Nothing changes when the labels don't overlap.
    effect((onCleanup) => {
      const el = this.ticks()?.nativeElement;
      this.scale();
      if (!el) return;
      const once = afterNextRender(() => this.measureTicks(el), { injector: this.injector });
      let ro: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => this.measureTicks(el));
        ro.observe(el);
        el.querySelectorAll('span').forEach((s) => ro!.observe(s));
      }
      onCleanup(() => {
        once.destroy();
        ro?.disconnect();
      });
    });
  }

  private measureTicks(el: HTMLElement): void {
    const spans = Array.from(el.querySelectorAll<HTMLElement>(':scope > span'));
    if (spans.length !== 3) return;
    const box = (s: HTMLElement): TickBox => {
      const r = s.getBoundingClientRect();
      return { left: r.left, right: r.right };
    };
    // The far end first (fixed), then cash paused, then warning: the warning label is the one that moves down.
    const [end, cash, warn] = ledgerTickRows([box(spans[2]), box(spans[1]), box(spans[0])]);
    const next: TickRow[] = [warn, cash, end];
    if (next.some((r, i) => r !== this.tickRows()[i])) this.tickRows.set(next);
  }

  // ── Forms ───────────────────────────────────────────────────────────────────
  readonly form = signal<LedgerForm>(null);
  readonly requestId = signal('');
  readonly amount = signal('');
  readonly direction = signal<-1 | 1>(-1);
  readonly reference = signal('');
  readonly note = signal('');
  readonly amountError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);

  private sub: Subscription | null = null;

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('driverId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.driverId.set(id);
        this.pageNo.set(1);
        this.data.set(null);
        this.load();
      });
  }

  load(): void {
    this.status.set('loading');
    this.sub?.unsubscribe();
    this.sub = this.api
      .ledger(this.driverId(), this.pageNo(), RIDE_MONEY_RULES.pageSize)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
          this.today.set(riyadhToday());
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  goPage(n: number): void {
    const p = Math.min(Math.max(1, n), this.pages());
    if (p === this.pageNo()) return;
    this.pageNo.set(p);
    this.load();
  }

  back(): void {
    this.router.navigateByUrl(this.router.url.split('/captains/')[0]);
  }

  openTrip(tripId: string | null): void {
    if (tripId) this.router.navigateByUrl(`${this.router.url.split('/money')[0]}/trips/${encodeURIComponent(tripId)}`);
  }

  // ── Payment / adjustment ────────────────────────────────────────────────────

  openForm(f: Exclude<LedgerForm, null>): void {
    this.form.set(f);
    // A new id per opened form; a retry of the same form sends the same one.
    this.requestId.set(newRequestId());
    this.amount.set('');
    this.direction.set(-1);
    this.reference.set('');
    this.note.set('');
    this.clearErrors();
    // BUG-5222: the dialog's cdkTrapFocus (auto-capture) moves focus to the amount once the dialog
    // is on the page, and gives it back to the opening button when it closes.
  }

  closeForm(): void {
    if (!this.saving()) this.form.set(null);
  }

  /** BUG-5222: Esc closes the form wherever focus is. An Esc a menu or picker already used is left alone. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (this.form() && !e.defaultPrevented) this.closeForm();
  }

  submit(): void {
    const f = this.form();
    if (!f || this.saving()) return;
    this.clearErrors();
    const h = riyalsToHalalas(this.amount());
    const note = this.note().trim();
    if (h === null || h <= 0) this.amountError.set(this.t('d3.ride.money.errors.amountRequired'));
    if (f === 'adjustment' && !note) this.noteError.set(this.t('d3.ride.money.errors.adjustmentNote'));
    if (note.length > this.noteMax) this.noteError.set(this.t('d3.ride.money.errors.noteTooLong', { max: this.noteMax }));
    if (this.amountError() || this.noteError()) return;

    this.saving.set(true);
    const id = this.driverId();
    const req = f === 'payment'
      ? this.api.addPayment(id, { amountHalalas: h!, reference: this.reference().trim() || null, note: note || null, requestId: this.requestId() })
      : this.api.addAdjustment(id, { amountHalalas: h! * this.direction(), note, requestId: this.requestId() });
    const amount = h! * (f === 'payment' ? 1 : this.direction());
    req.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.saving.set(false);
        this.form.set(null);
        this.pageNo.set(1);
        if (d.entries.items.length || d.debt.firstLimitHalalas > 0) this.data.set(d);
        else this.load();
        this.freshId.set(d.alreadyRecorded ? null : d.entries.items[0]?.entryId ?? null);
        if (d.alreadyRecorded) this.toastr.info(this.t('d3.ride.money.alreadyRecorded'));
        else this.toastr.success(this.t(f === 'payment' ? 'd3.ride.money.ledger.paymentDone' : 'd3.ride.money.ledger.adjustmentDone', { amount: this.signed(amount) }));
      },
      error: (err) => {
        // The form stays open with the same requestId, so sending again can't record twice.
        this.saving.set(false);
        const e = parseRideMoneyError(err);
        const text = rideMoneyErrorText(this.translate, e);
        if (e.target === 'amount') this.amountError.set(text);
        else if (e.target === 'note') this.noteError.set(text);
        else this.formError.set(text);
      },
    });
  }

  private clearErrors(): void {
    this.amountError.set(null);
    this.noteError.set(null);
    this.formError.set(null);
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  statusLabel(key: string): string {
    return moneyText(this.translate, 'driverStatus', key);
  }

  tone(key: string): string {
    return driverDebtTone(key);
  }

  kindText(e: RideLedgerEntry): string {
    return moneyText(this.translate, 'kind', e.kindKey, e.text);
  }

  look(e: RideLedgerEntry): { icon: string; tone: string } {
    return ledgerKindLook(e.kindKey, e.amountHalalas);
  }

  by(e: RideLedgerEntry): string {
    if (e.recordedBy === 'lfeen-payments') return this.t('d3.ride.money.paymentLink');
    return e.recordedBy || this.t('d3.ride.money.ledger.system');
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  day(utc: string | null): string {
    if (!utc) return '—';
    const t = Date.parse(utc);
    if (Number.isNaN(t)) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  ref(id: string | null): string {
    return shortRef(id);
  }

  initials(): string {
    return rideSafetyInitials(this.driverName() || '؟');
  }

  sar(h: number | null | undefined): string {
    return sar(h);
  }

  signed(h: number): string {
    return (h < 0 ? '−' : h > 0 ? '+' : '') + sar(h);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}
