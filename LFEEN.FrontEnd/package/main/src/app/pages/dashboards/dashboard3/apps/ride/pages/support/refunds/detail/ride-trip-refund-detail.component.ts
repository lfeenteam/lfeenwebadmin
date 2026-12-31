import { Component, DestroyRef, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription } from 'rxjs';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from 'src/app/pages/dashboards/dashboard3/utils/language-switch.util';
import { LoginService } from '../../../../../../services/login/login.service';
import { RideRiyalComponent } from '../../../../components/ride-riyal.component';
import {
  RIDE_TRIP_REFUND_APPROVE_PERMISSION, RIDE_TRIP_REFUND_RULES, RideTripRefundAction, RideTripRefundDetail,
} from '../../../../interfaces/ride-trip-refunds.model';
import { RIDE_TRIP_REFUNDS_LOCAL_DATA, RideTripRefundsApi } from '../../../../services/ride-trip-refunds.service';
import { RideSupportListMemory } from '../../../../services/ride-support.service';
import { RideTripRefundError, parseRideTripRefundError, rideTripRefundErrorText } from '../../../../utils/ride-trip-refunds-errors';
import { refundNotSent, riyalsToHalalas } from '../../../../utils/ride-trip-refunds-normalize';
import { riyadhToday } from '../../../../utils/ride-trips-normalize';
import { rideSafetyInitials } from '../../../safety/ride-safety-format';
import { rideTripStatusLabel, rideTripStatusTone, rideTripText, rideTripTime } from '../../../trips/ride-trips-format';
import { rideSupportAge } from '../../ride-support-format';
import { RideTripRefundTextGroup, rideRefundAmount, rideTripRefundShownStatus, rideTripRefundText } from '../ride-trip-refunds-format';

type PageStatus = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'unavailable' | 'error';
/** The form open on the side: approving (with the amount) or rejecting (with the reason). */
type RefundForm = 'approve' | 'reject' | null;

/**
 * TAS-4090: one refund request (support/refunds/:refundId): what the rider asked and why, what they
 * paid and the most that can go back, who took and decided it, and the trip. The buttons follow the
 * relay's can* flags (it knows who took it, the support limit, a refused card) and are shown only to
 * an admin with RideRefunds.Approve:
 *  - take (canTake) → the request is this admin's;
 *  - approve (canDecide): the amount (empty = all asked, ≤ refundable), the captain's share (only
 *    when the review shows it was the captain's fault, then the note is required) and an internal
 *    note. Above the support limit it waits for another admin;
 *  - confirm (canConfirm): the second admin sends it;
 *  - reject (canReject): a reason the rider sees, and an internal note;
 *  - send as points (canSendAsPoints): the card refused an approved refund.
 * Every decision answers the request as it is now, which the page shows at once.
 */
@Component({
  selector: 'app-ride-trip-refund-detail',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-trip-refund-detail.component.html',
  // The SOS report page's look (header, cards, key-values) is reused as it is.
  styleUrls: ['../../../safety/detail/ride-safety-detail.component.scss', './ride-trip-refund-detail.component.scss'],
})
export class RideTripRefundDetailComponent implements OnInit {
  private api = inject(RideTripRefundsApi);
  private memory = inject(RideSupportListMemory);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private core = inject(CoreService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_TRIP_REFUNDS_LOCAL_DATA;
  readonly lang = signal(this.core.getLanguage());
  readonly noteMax = RIDE_TRIP_REFUND_RULES.noteMax;

  readonly refundId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideTripRefundDetail | null>(null);
  readonly refreshing = signal(false);
  readonly now = signal(Date.now());
  readonly today = signal(riyadhToday());

  readonly form = signal<RefundForm>(null);
  readonly amount = signal('');
  readonly captain = signal('');
  readonly note = signal('');
  readonly rejectionKey = signal('');
  readonly amountError = signal<string | null>(null);
  readonly captainError = signal<string | null>(null);
  readonly noteError = signal<string | null>(null);
  readonly rejectionError = signal<string | null>(null);
  readonly formError = signal<string | null>(null);
  /** A one-click action asked once and waiting for its second click (confirm / send as points). */
  readonly armed = signal<RideTripRefundAction | null>(null);
  readonly busy = signal(false);

  readonly canApprove = computed(() => this.localData || hasPermission(this.login.permissions(), RIDE_TRIP_REFUND_APPROVE_PERMISSION));
  readonly refund = computed(() => this.detail()?.refund ?? null);
  readonly trip = computed(() => this.detail()?.trip ?? null);
  readonly shownStatus = computed(() => {
    const r = this.refund();
    return r ? rideTripRefundShownStatus(r) : 'requested';
  });
  readonly notSent = computed(() => {
    const r = this.refund();
    return !!r && refundNotSent(r);
  });
  /** Still waiting on support (anything but sent, rejected or withdrawn). */
  readonly isWaiting = computed(() => ['requested', 'in_review', 'awaiting_approval'].includes(this.refund()?.statusKey ?? '') || this.notSent());
  /** Any decision the relay allows now (before the permission is applied). */
  readonly anyAction = computed(() => {
    const d = this.detail();
    return !!d && (d.canTake || d.canDecide || d.canConfirm || d.canReject || d.canSendAsPoints);
  });
  readonly showActions = computed(() => this.anyAction() && this.canApprove());
  /** Waiting, and the relay would let someone act, but this admin may only view it. */
  readonly viewOnly = computed(() => this.isWaiting() && this.anyAction() && !this.canApprove());
  /** In review by someone else: the decision is theirs. */
  readonly takenByOther = computed(() => {
    const d = this.detail();
    return !!d && d.refund.statusKey === 'in_review' && !d.canDecide && !!d.refund.takenBy;
  });

  /** The amount typed (halalas), or what was asked when empty. */
  readonly amountHalalas = computed(() => riyalsToHalalas(this.amount()) ?? this.refund()?.requestedHalalas ?? 0);
  readonly captainHalalas = computed(() => riyalsToHalalas(this.captain()) ?? 0);
  /** The typed amount is above the support limit: another admin will confirm it. */
  readonly needsSecond = computed(() => {
    const d = this.detail();
    return !!d && d.supportLimitHalalas > 0 && this.amountHalalas() > d.supportLimitHalalas;
  });
  /** A second approval is part of this refund's path (awaiting it, or already confirmed). */
  readonly hasSecondStep = computed(() => {
    const r = this.refund();
    const d = this.detail();
    if (!r || !d) return false;
    return r.statusKey === 'awaiting_approval' || !!r.confirmedBy || (d.supportLimitHalalas > 0 && (r.approvedHalalas ?? 0) > d.supportLimitHalalas);
  });
  readonly rejectionLabel = computed(() => {
    this.lang();
    const r = this.refund();
    return r?.rejectionKey ? this.rejection(r.rejectionKey) : '';
  });

  private loadSub: Subscription | null = null;

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now()), 30_000);
    this.destroyRef.onDestroy(() => clearInterval(tick));
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(map((p) => p.get('refundId') ?? ''), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        this.refundId.set(id);
        this.detail.set(null);
        this.closeForm();
        this.load();
      });

    // A language switch from the header: the relay's words (rejection labels) come in the request's
    // language, so the request is read again without blanking the page. An open form keeps its values.
    languageSwitches(this.translate, this.core.getLanguage())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((lang) => {
        this.lang.set(lang);
        this.load(this.status() === 'ready');
      });
  }

  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .get(this.refundId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => this.show(d),
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideTripRefundError(err);
          this.status.set(
            e.target === 'notFound' ? 'notFound'
            : e.target === 'forbidden' ? 'forbidden'
            : e.target === 'unavailable' ? 'unavailable'
            : 'error'
          );
        },
      });
  }

  /** Back to the refunds tab, with its filters and page as they were (when the list was last there). */
  back(): void {
    const last = this.memory.params();
    const params = last['tab'] === 'refunds' ? last : { tab: 'refunds' };
    this.router.navigate(['../..'], { relativeTo: this.route, queryParams: params });
  }

  /** The trip's own page (/d3/ride/trips/:tripId). */
  openTrip(): void {
    const id = this.trip()?.trip.tripId || this.refund()?.tripId;
    if (id) this.router.navigate(['../../../trips', id], { relativeTo: this.route });
  }

  // ── Decisions ───────────────────────────────────────────────────────────────

  openForm(f: Exclude<RefundForm, null>): void {
    this.closeForm();
    this.form.set(f);
    this.focus(f === 'approve' ? '#rtrd-amount' : '#rtrd-reason');
  }

  closeForm(): void {
    this.form.set(null);
    this.amount.set('');
    this.captain.set('');
    this.note.set('');
    this.rejectionKey.set('');
    this.armed.set(null);
    this.clearErrors();
  }

  onAmount(v: string): void {
    this.amount.set(v);
    this.amountError.set(null);
  }

  onCaptain(v: string): void {
    this.captain.set(v);
    this.captainError.set(null);
  }

  onNote(v: string): void {
    this.note.set(v);
    this.noteError.set(null);
  }

  onReason(v: string): void {
    this.rejectionKey.set(v);
    this.rejectionError.set(null);
  }

  take(): void {
    if (!this.detail()?.canTake) return;
    this.run('take', this.api.act(this.refundId(), 'take'));
  }

  /** Confirm and send-as-points move money: the first click arms, the second sends. */
  press(action: 'confirm' | 'send-as-points'): void {
    const d = this.detail();
    if (!d || (action === 'confirm' ? !d.canConfirm : !d.canSendAsPoints)) return;
    if (this.armed() !== action) {
      this.armed.set(action);
      return;
    }
    this.run(action, this.api.act(this.refundId(), action));
  }

  submitApprove(): void {
    const d = this.detail();
    if (!d || !d.canDecide || this.busy()) return;
    this.clearErrors();
    const typed = this.amount().trim();
    const amount = typed ? riyalsToHalalas(typed) : null;
    const captainTyped = this.captain().trim();
    const captain = captainTyped ? riyalsToHalalas(captainTyped) : null;
    const note = this.note().trim();
    const limit = d.refundableHalalas;
    const finalAmount = amount ?? d.refund.requestedHalalas;

    if (typed && (amount === null || amount <= 0)) this.amountError.set(this.t('errors.amountInvalid'));
    else if (finalAmount > limit) this.amountError.set(this.t('errors.amountTooHigh', { max: rideRefundAmount(limit) }));
    if (captainTyped && captain === null) this.captainError.set(this.t('errors.amountInvalid'));
    else if ((captain ?? 0) > Math.min(d.captainMaxHalalas, finalAmount)) {
      this.captainError.set(this.t('errors.captainTooHigh', { max: rideRefundAmount(Math.min(d.captainMaxHalalas, finalAmount)) }));
    }
    if ((captain ?? 0) > 0 && !note) this.noteError.set(this.t('errors.noteRequired'));
    else if (note.length > this.noteMax) this.noteError.set(this.t('errors.noteTooLong', { max: this.noteMax }));
    if (this.amountError() || this.captainError() || this.noteError()) {
      this.focus(this.amountError() ? '#rtrd-amount' : this.captainError() ? '#rtrd-captain' : '#rtrd-note');
      return;
    }
    this.run('approve', this.api.approve(this.refundId(), {
      amountHalalas: amount,
      captainHalalas: captain && captain > 0 ? captain : null,
      note: note || null,
    }));
  }

  submitReject(): void {
    const d = this.detail();
    if (!d || !d.canReject || this.busy()) return;
    this.clearErrors();
    const key = this.rejectionKey();
    const note = this.note().trim();
    if (!key) this.rejectionError.set(this.t('errors.rejectionRequired'));
    if (note.length > this.noteMax) this.noteError.set(this.t('errors.noteTooLong', { max: this.noteMax }));
    if (this.rejectionError() || this.noteError()) {
      this.focus(this.rejectionError() ? '#rtrd-reason' : '#rtrd-note');
      return;
    }
    this.run('reject', this.api.reject(this.refundId(), { rejectionKey: key, note: note || null }));
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  text(group: RideTripRefundTextGroup, key: string | null): string {
    return rideTripRefundText(this.translate, group, key);
  }

  /** A rejection reason: the relay's label when it sent one, else the translation. */
  rejection(key: string): string {
    const fromRelay = this.detail()?.rejections.find((r) => r.key === key)?.label;
    return fromRelay || this.text('rejection', key);
  }

  reason(): string {
    const r = this.refund();
    return r?.reasonKey ? this.text('reason', r.reasonKey) : '—';
  }

  money(h: number | null | undefined): string {
    return rideRefundAmount(h);
  }

  tripText(group: 'payment', key: string | null): string {
    return rideTripText(this.translate, group, key);
  }

  tripStatus(key: string | null, text?: string | null): string {
    return key ? rideTripStatusLabel(this.translate, key, text) : '—';
  }

  tripTone(key: string | null): string {
    return rideTripStatusTone(key ?? '');
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  when(utc: string | null): string {
    const t = this.time(utc);
    return [t.day, t.time].filter(Boolean).join(' ') || '—';
  }

  age(utc: string | null): string {
    return rideSupportAge(this.translate, utc, this.now());
  }

  initials(name: string | null | undefined): string {
    return rideSafetyInitials(name);
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  private show(d: RideTripRefundDetail): void {
    this.refreshing.set(false);
    this.detail.set(d);
    this.status.set('ready');
    this.now.set(Date.now());
    this.today.set(riyadhToday());
    // A form the relay no longer allows closes (someone else acted meanwhile).
    if (this.form() === 'approve' && !d.canDecide) this.closeForm();
    if (this.form() === 'reject' && !d.canReject) this.closeForm();
    if (this.armed() === 'confirm' && !d.canConfirm) this.armed.set(null);
    if (this.armed() === 'send-as-points' && !d.canSendAsPoints) this.armed.set(null);
  }

  private run(kind: 'take' | 'approve' | 'reject' | 'confirm' | 'send-as-points', call: Observable<RideTripRefundDetail>): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.formError.set(null);
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.busy.set(false);
        this.closeForm();
        this.show(d);
        const done = kind === 'approve' && d.refund.statusKey === 'awaiting_approval' ? 'approvedAwaiting' : kind;
        this.toastr.success(this.t(`detail.done.${done}`, { number: d.refund.number || '' }));
      },
      error: (err) => {
        this.busy.set(false);
        this.armed.set(null);
        this.showError(parseRideTripRefundError(err));
      },
    });
  }

  private showError(e: RideTripRefundError): void {
    const message = rideTripRefundErrorText(this.translate, e, { max: e.maxHalalas !== null ? rideRefundAmount(e.maxHalalas) : '' });
    switch (e.target) {
      case 'amount':
        // The highest amount allowed comes with the refusal; say it under the field.
        this.amountError.set(e.maxHalalas !== null ? this.t('errors.amountTooHigh', { max: rideRefundAmount(e.maxHalalas) }) : message);
        this.focus('#rtrd-amount');
        break;
      case 'note':
        this.noteError.set(message);
        this.focus('#rtrd-note');
        break;
      case 'rejection':
        this.rejectionError.set(message);
        this.focus('#rtrd-reason');
        break;
      case 'decided':
      case 'conflict':
      case 'anotherAgent':
        // Someone acted meanwhile, or this admin decided it and can't confirm it: say so and show it as it is now.
        this.toastr.warning(message);
        this.load(true);
        break;
      case 'notFound':
        this.status.set('notFound');
        break;
      default:
        this.formError.set(message);
    }
  }

  private clearErrors(): void {
    this.amountError.set(null);
    this.captainError.set(null);
    this.noteError.set(null);
    this.rejectionError.set(null);
    this.formError.set(null);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(`d3.ride.support.refunds.${key}`, params);
  }

  private focus(selector: string): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus());
  }
}
