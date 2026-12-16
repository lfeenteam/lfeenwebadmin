import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingActivityLogApiItem, BookingActivityLogSource } from '../../interfaces/booking.model';
import { formatLocalizedDateTime } from 'src/app/utils/date-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

type LogActivityType = 'check' | 'payment';

interface LogActivityView {
  type: LogActivityType;
  icon: string;
  title: string;
  /** Reason / summary under the title; null when the API sends none. */
  details: string | null;
  date: string;
  time: string;
  actor: string;
}

const SOURCE_LABEL_KEY: Record<BookingActivityLogSource, string> = {
  Admin: 'd3.bookings.detail.logTab.source.admin',
  Merchant: 'd3.bookings.detail.logTab.source.merchant',
  Guest: 'd3.bookings.detail.logTab.source.guest',
  System: 'd3.bookings.detail.logTab.source.system',
};

/** The value for the UI language, then the Accept-Language one; trimmed, null when all are empty. */
function pickLang(lang: string, ar?: string | null, en?: string | null, fallback?: string | null): string | null {
  const preferred = lang === 'en' ? en : ar;
  return preferred?.trim() || fallback?.trim() || null;
}

/** Filler words the core's generic summaries add around the action name ("تم …", "… was …"). */
const FILLER_WORDS = new Set(['تم', 'تمت', 'قد', 'was', 'were', 'has', 'have', 'been', 'is', 'the', 'a', 'an']);

function meaningfulWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')          // harakat / tatweel
    .replace(/[.,،:;!?؟()«»"'\-–—]/g, ' ')
    .split(/\s+/)
    .filter(w => w && !FILLER_WORDS.has(w))
    .map(w => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w)); // الحجز ≡ حجز
}

/**
 * True when `details` only restates the title — the core's default summary when no reason was
 * typed ("Booking cancelled" → "Booking was cancelled", «إلغاء حجز» → «تم إلغاء الحجز»).
 * A real reason or payment summary has words the title doesn't, so it's kept.
 */
function restatesTitle(details: string, title: string): boolean {
  const titleWords = new Set(meaningfulWords(title));
  const detailWords = meaningfulWords(details);
  return detailWords.every(w => titleWords.has(w));
}

@Component({
  selector: 'app-booking-log-tab',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, AppPluralPipe],
  templateUrl: './booking-log-tab.component.html',
  styleUrl: './booking-log-tab.component.scss'
})
export class BookingLogTabComponent implements OnChanges {
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private destroyRef = inject(DestroyRef);

  @Input() bookingId: string | null = null;

  loading = false;
  loadError = false;
  activities: LogActivityView[] = [];
  private loadSub?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['bookingId'] && this.bookingId) {
      this.fetchActivityLog(this.bookingId);
    }
  }

  /** «إعادة المحاولة» after a failed load: asks the API again without closing the drawer. */
  retry(): void {
    if (this.bookingId) this.fetchActivityLog(this.bookingId);
  }

  private fetchActivityLog(bookingId: string): void {
    // A late reply from an earlier request (other booking, or the failed try) must not win.
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.activities = [];

    this.loadSub = this.bookingService.getBookingActivityLog(bookingId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: items => {
        this.activities = items.map(item => this.mapActivity(item));
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.loadError = true;
      },
    });
  }

  mapActivity(item: BookingActivityLogApiItem): LogActivityView {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    const dt = formatLocalizedDateTime(item.atUtc, lang);
    const type: LogActivityType = item.actionKey?.toUpperCase().includes('PAYMENT') ? 'payment' : 'check';
    const title = pickLang(lang, item.labelAr, item.labelEn, item.label) || '-';
    const details = pickLang(lang, item.detailsAr, item.detailsEn, item.details);

    return {
      type,
      icon: type === 'payment' ? 'credit-card' : 'check',
      title,
      // Only a line that adds something: no repeat of the title, nor the generic "تم …" summary.
      details: details && !restatesTitle(details, title) ? details : null,
      date: dt?.date ?? '-',
      time: dt?.time ?? '-',
      actor: item.actorName?.trim() || this.translate.instant(SOURCE_LABEL_KEY[item.source] ?? SOURCE_LABEL_KEY.System),
    };
  }
}
