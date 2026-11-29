import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BookingService } from '../../services/booking.service';
import { BookingFinancialSummary } from '../../interfaces/booking.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

interface FinanceSummaryView {
  nightlyRate: number;
  nights: number;
  baseRent: number;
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
    return {
      nightlyRate: item.pricePerNight ?? 0,
      nights: item.nights ?? 0,
      // The API splits the total into base rent and fees; an older API without
      // the split is treated as rent only, as before.
      baseRent: item.baseRentAmount ?? totalRent,
      additionalFees: item.additionalFeesAmount ?? 0,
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
