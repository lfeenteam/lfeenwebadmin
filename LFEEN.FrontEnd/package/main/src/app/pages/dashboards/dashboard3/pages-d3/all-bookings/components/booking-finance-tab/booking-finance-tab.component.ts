import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingFinancialSummary, BookingStatus } from '../../interfaces/booking.model';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

/**
 * Why the total is below the base rent:
 * - `discount`: a coupon or offer lowered the price.
 * - `cancellation` / `noShow` / `expiry`: the booking was cancelled, the guest did not show up,
 *   or the unpaid hold expired, so the whole rent is no longer charged (the API sends it as a
 *   discount of the full rent). Only when nothing is left to charge: a closed booking with a
 *   total above 0 keeps the discount label, as its reduction is the coupon / offer applied
 *   when it was booked (BUG-4444, BUG-4470).
 * An early checkout is not a kind here: the API sends its part of the reduction on its own
 * (earlyCheckoutReductionAmount), shown in its own row next to whatever is left.
 */
type ReductionKind = 'discount' | 'cancellation' | 'noShow' | 'expiry';

/** discountReason value for a reduction that comes from an early-checkout settlement. */
const EARLY_CHECKOUT_REASON = 'EarlyCheckout';

interface FinanceSummaryView {
  nightlyRate: number;
  nights: number;
  baseRent: number;
  /** Everything taken off the base rent: the discount plus the early checkout (0 when none). */
  reduction: number;
  /** Part of reduction waived by an early checkout (unused nights); 0 when none. */
  earlyCheckoutReduction: number;
  additionalFees: number;
  /** BUG-4648: rest of the total not covered by the lines above, as the API sends it (+/−; 0 when none). */
  otherAdjustments: number;
  totalRent: number;
  /** Still owed by the guest (never negative). */
  remainingAmount: number;
  /** Owed back to the guest, as the API computes it (0 when none). */
  refundDue: number;
  paidAmount: number;
  deposit: {
    /**
     * The unit takes a deposit (or one was paid anyway). False only when the API says the unit
     * has none and nothing was paid, so the tab says so instead of showing a 0 deposit.
     */
    hasDeposit: boolean;
    total: number;
    paid: number;
    /** As the API sends it; read depositRemaining for the shown value. */
    remaining: number;
    /** The API says the booking is closed, so no deposit will be collected. */
    closedByApi: boolean;
  };
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

/** Booking statuses after which no deposit is collected from the guest. */
const DEPOSIT_CLOSED_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>(['cancelled', 'expired', 'no_show']);

/**
 * Booking statuses after which no rent is collected from the guest. A no-show is left out:
 * whether the guest still owes for it is the API's call, so its remainder is shown as sent.
 */
const RENT_CLOSED_STATUSES: ReadonlySet<BookingStatus> = new Set<BookingStatus>(['cancelled', 'expired']);

@Component({
  selector: 'app-booking-finance-tab',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, AppPluralPipe],
  templateUrl: './booking-finance-tab.component.html',
  styleUrl: './booking-finance-tab.component.scss'
})
export class BookingFinanceTabComponent implements OnChanges {
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private destroyRef = inject(DestroyRef);

  @Input() bookingId: string | null = null;
  /** Booking status, to tell a cancellation / no-show apart from a discount. */
  @Input() bookingStatus: BookingStatus | null = null;

  loading = false;
  loadError = false;
  finance: FinanceSummaryView | null = null;
  private loadSub?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['bookingId'] && this.bookingId) {
      this.fetchFinanceSummary(this.bookingId);
    }
  }

  /** «إعادة المحاولة» after a failed load: asks the API again without closing the drawer. */
  retry(): void {
    if (this.bookingId) this.fetchFinanceSummary(this.bookingId);
  }

  private fetchFinanceSummary(bookingId: string): void {
    // A late reply from an earlier request (other booking, or the failed try) must not win.
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.finance = null;

    this.loadSub = this.bookingService.getBookingFinancialSummary(bookingId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: item => {
        this.finance = this.mapFinance(item);
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.loadError = true;
      },
    });
  }

  private mapFinance(item: BookingFinancialSummary): FinanceSummaryView {
    const totalRent = item.totalRentAmount ?? 0;
    // The API splits the total into base rent, discount and fees; an older API without
    // the split is treated as rent only, as before.
    const baseRent = item.baseRentAmount ?? totalRent;
    const additionalFees = item.additionalFeesAmount ?? 0;
    // BUG-4648: the API sends null under 0.01; a rounding leftover is not shown either.
    const sentOther = roundMoney(item.otherAdjustmentsAmount ?? 0);
    const otherAdjustments = Math.abs(sentOther) < 0.01 ? 0 : sentOther;
    // An API without discountAmount still lets us close the sum ourselves.
    const discount = item.discountAmount ?? Math.max(0, roundMoney(baseRent + additionalFees + otherAdjustments - totalRent));
    const sentEarlyCheckout = Math.max(0, item.earlyCheckoutReductionAmount ?? 0);
    let reduction = discount;
    let earlyCheckoutReduction = 0;
    const separateSumCloses = sentEarlyCheckout > 0
      && Math.abs(roundMoney(baseRent - discount + additionalFees - sentEarlyCheckout + otherAdjustments - totalRent)) < 0.01;
    if (separateSumCloses) {
      // Since REL-0925 (BUG-4648) the early checkout is sent on its own, next to the real discount:
      // base − discount + fees − early checkout + other = total. Checked before discountReason, as
      // the API now sends "EarlyCheckout" only as a flag that the amount exists, while discountAmount
      // stays the real discount. Shown only when the sum closes this way, so an amount the total
      // does not include is ignored.
      earlyCheckoutReduction = sentEarlyCheckout;
      reduction = roundMoney(discount + sentEarlyCheckout);
    } else if (item.discountReason === EARLY_CHECKOUT_REASON) {
      // Before REL-0925 the early checkout was part of discountAmount, flagged by discountReason.
      // Capped at the reduction so the rest never goes negative.
      earlyCheckoutReduction = Math.min(discount, item.earlyCheckoutReductionAmount == null ? discount : sentEarlyCheckout);
    }
    return {
      nightlyRate: item.pricePerNight ?? 0,
      nights: item.nights ?? 0,
      baseRent,
      reduction,
      earlyCheckoutReduction,
      additionalFees,
      otherAdjustments,
      totalRent,
      paidAmount: item.paidRentAmount ?? 0,
      // An older API sends a negative remainder when the guest paid more than is due.
      remainingAmount: Math.max(0, item.remainingRentAmount ?? 0),
      // Taken from the API only: it alone knows whether the refund was closed without
      // paying, so it is never worked out from a negative remainder here.
      refundDue: Math.max(0, item.refundDueAmount ?? 0),
      deposit: {
        // An older API without unitHasDeposit keeps showing the amounts as before. A deposit
        // already paid is never hidden, even if the unit dropped its deposit afterwards.
        hasDeposit: item.unitHasDeposit !== false || (item.paidDepositAmount ?? 0) > 0,
        total: item.requiredDepositAmount ?? 0,
        paid: item.paidDepositAmount ?? 0,
        remaining: item.remainingDepositAmount ?? 0,
        closedByApi: item.depositCollectionClosed === true,
      },
    };
  }

  /** The unit has no deposit: the tab says «لا يوجد مبلغ تأمين» instead of 0 / 0 / 0. */
  get noDeposit(): boolean {
    return !!this.finance && !this.finance.deposit.hasDeposit;
  }

  /**
   * A closed booking collects no deposit. The API says so with depositCollectionClosed;
   * the booking status covers an older API that still sends the full required amount.
   * Not shown for a unit without a deposit: there was never one to collect.
   */
  get depositClosed(): boolean {
    return !!this.finance && !this.noDeposit && (this.finance.deposit.closedByApi
      || (!!this.bookingStatus && DEPOSIT_CLOSED_STATUSES.has(this.bookingStatus)));
  }

  /** Deposit still to collect from the guest: 0 once the booking is closed. */
  get depositRemaining(): number {
    return this.depositClosed ? 0 : (this.finance?.deposit.remaining ?? 0);
  }

  /** Translation key of the note under a closed booking's deposit. */
  get depositClosedNoteKey(): string {
    const reason = this.bookingStatus === 'cancelled' ? 'cancelled'
      : this.bookingStatus === 'expired' ? 'expired'
      : this.bookingStatus === 'no_show' ? 'noShow'
      : 'closed';
    return `d3.bookings.detail.financeTab.depositClosedNote.${reason}`;
  }

  /**
   * A cancelled / no-show / expired booking is labelled as waived only when its whole rent was
   * dropped (total 0). With a total above 0 the reduction is the coupon / offer applied when it
   * was booked, so it stays a discount (BUG-4470, same rule as BUG-4444 for expired).
   */
  get reductionKind(): ReductionKind {
    if (!this.finance || this.finance.totalRent > 0) return 'discount';
    if (this.bookingStatus === 'cancelled') return 'cancellation';
    if (this.bookingStatus === 'no_show') return 'noShow';
    if (this.bookingStatus === 'expired') return 'expiry';
    return 'discount';
  }

  /**
   * Part of the reduction waived by an early checkout. Never for a cancelled / no-show booking:
   * the guest never stayed, so there is no early checkout (the API sends no such reason anyway).
   */
  get earlyCheckoutReduction(): number {
    if (!this.finance || this.reductionKind !== 'discount') return 0;
    if (this.bookingStatus === 'cancelled' || this.bookingStatus === 'no_show') return 0;
    return this.finance.earlyCheckoutReduction;
  }

  /** Rent still to collect from the guest: 0 once the booking is cancelled or expired. */
  get rentRemaining(): number {
    if (!this.finance) return 0;
    if (this.bookingStatus && RENT_CLOSED_STATUSES.has(this.bookingStatus)) return 0;
    return this.finance.remainingAmount;
  }

  /** What is left of the reduction after the early checkout: the discount / cancellation / no-show row. */
  get otherReduction(): number {
    if (!this.finance) return 0;
    return Math.max(0, roundMoney(this.finance.reduction - this.earlyCheckoutReduction));
  }

  /**
   * BUG-4648: rest of the total not covered by the other lines (+/−). Not shown when the whole
   * rent was waived (cancelled / no-show / expired with total 0): that note explains the total.
   */
  get otherAdjustments(): number {
    if (!this.finance || this.isWaivedEntirely) return 0;
    return this.finance.otherAdjustments;
  }

  /** otherAdjustments without its sign; the row shows the sign itself. */
  get otherAdjustmentsAbs(): number {
    return Math.abs(this.otherAdjustments);
  }

  /** The total differs from nights × rate, so the breakdown rows are needed to explain it. */
  get hasAdjustments(): boolean {
    return !!this.finance
      && (this.finance.reduction > 0 || this.finance.additionalFees > 0 || this.finance.otherAdjustments !== 0);
  }

  /** Cancelled / no-show / expired booking with nothing left to charge: say so instead of showing a sum. */
  get isWaivedEntirely(): boolean {
    return !!this.finance && this.reductionKind !== 'discount' && this.finance.reduction > 0 && this.finance.totalRent <= 0;
  }

  /** Translation key of the reduction row label. */
  get reductionLabelKey(): string {
    return `d3.bookings.detail.financeTab.reduction.${this.reductionKind}`;
  }

  /** Line under the total: how it is made of rent, reduction and fees. */
  get heroBreakdown(): string {
    const f = this.finance;
    if (!f) return '';
    const t = (key: string, params?: Record<string, unknown>) =>
      this.translate.instant(`d3.bookings.detail.financeTab.${key}`, params);

    if (this.isWaivedEntirely) return t(`waivedNote.${this.reductionKind}`);

    let text = t('breakdown.rent', { amount: this.formatAmount(f.baseRent) });
    if (this.earlyCheckoutReduction > 0) {
      text += ' − ' + t('breakdown.earlyCheckout', { amount: this.formatAmount(this.earlyCheckoutReduction) });
    }
    if (this.otherReduction > 0) {
      text += ' − ' + t(`breakdown.${this.reductionKind}`, { amount: this.formatAmount(this.otherReduction) });
    }
    if (f.additionalFees > 0) {
      text += ' + ' + t('breakdown.fees', { amount: this.formatAmount(f.additionalFees) });
    }
    const other = this.otherAdjustments;
    if (other !== 0) {
      text += (other > 0 ? ' + ' : ' − ') + t('breakdown.otherAdjustments', { amount: this.formatAmount(this.otherAdjustmentsAbs) });
    }
    return text;
  }

  /** Share of the total already paid, for the progress bar (0–100). */
  get paidPercent(): number {
    const total = this.finance?.totalRent ?? 0;
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, ((this.finance?.paidAmount ?? 0) / total) * 100));
  }

  /** Always two decimals ("648.70", "0.00"), like the bookings list behind the drawer (BUG-4404, BUG-4499). */
  formatAmount(amount: number | null | undefined): string {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    return formatSarAmount(amount, lang);
  }

  get currencyIconEn(): boolean {
    return (this.translate.currentLang || this.translate.defaultLang) === 'en';
  }
}
