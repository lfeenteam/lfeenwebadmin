import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BookingService } from '../../services/booking.service';
import { BookingFinancialSummary, BookingStatus } from '../../interfaces/booking.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

/**
 * Why the total is below the base rent:
 * - `discount`: a coupon or offer lowered the price.
 * - `cancellation` / `noShow`: the booking was cancelled or the guest did not show up,
 *   so the nights (or part of them) are no longer charged — not a discount.
 */
type ReductionKind = 'discount' | 'cancellation' | 'noShow';

interface FinanceSummaryView {
  nightlyRate: number;
  nights: number;
  baseRent: number;
  /** Amount the total is below the base rent (0 when it is not). */
  reduction: number;
  additionalFees: number;
  totalRent: number;
  remainingAmount: number;
  paidAmount: number;
  deposit: {
    total: number;
    paid: number;
    remaining: number;
  };
}

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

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

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['bookingId'] && this.bookingId) {
      this.fetchFinanceSummary(this.bookingId);
    }
  }

  private fetchFinanceSummary(bookingId: string): void {
    this.loading = true;
    this.loadError = false;
    this.finance = null;

    this.bookingService.getBookingFinancialSummary(bookingId)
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
    // An API without discountAmount still lets us close the sum ourselves.
    const reduction = item.discountAmount ?? Math.max(0, roundMoney(baseRent + additionalFees - totalRent));
    return {
      nightlyRate: item.pricePerNight ?? 0,
      nights: item.nights ?? 0,
      baseRent,
      reduction,
      additionalFees,
      totalRent,
      paidAmount: item.paidRentAmount ?? 0,
      remainingAmount: item.remainingRentAmount ?? 0,
      deposit: {
        total: item.requiredDepositAmount ?? 0,
        paid: item.paidDepositAmount ?? 0,
        remaining: item.remainingDepositAmount ?? 0,
      },
    };
  }

  get reductionKind(): ReductionKind {
    if (this.bookingStatus === 'cancelled') return 'cancellation';
    if (this.bookingStatus === 'no_show') return 'noShow';
    return 'discount';
  }

  /** The total differs from nights × rate, so the breakdown rows are needed to explain it. */
  get hasAdjustments(): boolean {
    return !!this.finance && (this.finance.reduction > 0 || this.finance.additionalFees > 0);
  }

  /** Cancelled / no-show booking with nothing left to charge: say so instead of showing a sum. */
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
    if (f.reduction > 0) {
      text += ' − ' + t(`breakdown.${this.reductionKind}`, { amount: this.formatAmount(f.reduction) });
    }
    if (f.additionalFees > 0) {
      text += ' + ' + t('breakdown.fees', { amount: this.formatAmount(f.additionalFees) });
    }
    return text;
  }

  /** Share of the total already paid, for the progress bar (0–100). */
  get paidPercent(): number {
    const total = this.finance?.totalRent ?? 0;
    if (total <= 0) return 0;
    return Math.max(0, Math.min(100, ((this.finance?.paidAmount ?? 0) / total) * 100));
  }

  formatAmount(amount: number): string {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    return amount.toLocaleString(appLocale(lang));
  }

  get currencyIconEn(): boolean {
    return (this.translate.currentLang || this.translate.defaultLang) === 'en';
  }
}
