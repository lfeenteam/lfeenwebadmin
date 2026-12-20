import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { EMPTY, Subscription, expand, reduce } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingServiceRequestApiItem, BookingServiceRequestListResponse } from '../../interfaces/booking.model';
import { formatLocalizedDayMonth } from 'src/app/utils/date-format.util';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';

type ServiceRequestStatusTone = 'done' | 'closed' | 'open';

interface ServiceRequestView {
  id: string;
  name: string;
  date: string;
  price: number | null;
  isFree: boolean;
  statusLabel: string;
  statusTone: ServiceRequestStatusTone;
  /** Only prices the guest agreed to count toward the total (not proposed / cancelled / rejected). */
  countsTowardTotal: boolean;
  /** Priced but not yet agreed (e.g. PriceProposed): shown with a «proposed» hint, kept out of the total. */
  isProposed: boolean;
  rating: number | null;
  ratingLabel: string | null;
  icon: string;
}

const CLOSED_STATUS_KEYS = ['cancelled', 'canceled', 'rejected'];

/** Fallback when the API doesn't send countsTowardTotal: statuses with an agreed price. */
const AGREED_PRICE_STATUS_KEYS = [
  'priceapproved',
  'paymentpendingmanual',
  'paidmanually',
  'releasedtotask',
  'inprogress',
  'completed',
];

/** The API caps pageSize at 50; follow pages so the list and total aren't cut at 50. */
const SERVICE_REQUESTS_PAGE_SIZE = 50;
const SERVICE_REQUESTS_MAX_PAGES = 20;

@Component({
  selector: 'app-booking-services-tab',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './booking-services-tab.component.html',
  styleUrl: './booking-services-tab.component.scss'
})
export class BookingServicesTabComponent implements OnChanges {
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private destroyRef = inject(DestroyRef);

  @Input() bookingId: string | null = null;

  loading = false;
  loadError = false;
  requests: ServiceRequestView[] = [];
  /** Server-side count; may exceed requests.length only if the page cap was hit. */
  totalCount = 0;
  private loadSub?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['bookingId'] && this.bookingId) {
      this.fetchServiceRequests(this.bookingId);
    }
  }

  get total(): number {
    return this.requests.reduce((sum, r) => sum + (r.countsTowardTotal ? (r.price ?? 0) : 0), 0);
  }

  formatAmount(amount: number): string {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    return formatLocalizedNumber(amount, lang);
  }

  get currencyIconEn(): boolean {
    return (this.translate.currentLang || this.translate.defaultLang) === 'en';
  }

  /** «إعادة المحاولة» after a failed load: asks the API again without closing the drawer. */
  retry(): void {
    if (this.bookingId) this.fetchServiceRequests(this.bookingId);
  }

  private fetchServiceRequests(bookingId: string): void {
    // A late reply from an earlier request (other booking, or the failed try) must not win.
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.requests = [];
    this.totalCount = 0;

    this.loadSub = this.bookingService.getBookingServiceRequests(bookingId, 1, SERVICE_REQUESTS_PAGE_SIZE)
      .pipe(
        expand(res => {
          const next = this.nextPageOf(res);
          return next !== null && next <= SERVICE_REQUESTS_MAX_PAGES
            ? this.bookingService.getBookingServiceRequests(bookingId, next, SERVICE_REQUESTS_PAGE_SIZE)
            : EMPTY;
        }),
        reduce(
          (acc, res) => ({
            items: acc.items.concat(res.data ?? []),
            totalCount: Math.max(acc.totalCount, res.totalCount ?? 0),
          }),
          { items: [] as BookingServiceRequestApiItem[], totalCount: 0 },
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
      next: ({ items, totalCount }) => {
        // Guard against an item repeated across pages if the list shifted mid-load.
        const seen = new Set<string>();
        const unique = items.filter(item => !seen.has(item.externalId) && !!seen.add(item.externalId));
        this.requests = unique.map(item => this.mapRequest(item));
        this.totalCount = Math.max(totalCount, this.requests.length);
        this.loading = false;
      },
      error: () => {
        this.loading = false;
        this.loadError = true;
      },
    });
  }

  private mapRequest(item: BookingServiceRequestApiItem): ServiceRequestView {
    // The API localizes title / statusLabel / overallRatingLabel by Accept-Language,
    // so they are shown as-is; the raw enums (requestType, status) are never displayed.
    const statusKey = (item.statusKey || item.status || '').toLowerCase().replace(/[^a-z]/g, '');
    const isClosed = CLOSED_STATUS_KEYS.includes(statusKey);
    const hasRating = item.isRated && item.overallRating !== null && item.overallRating !== undefined;
    const isFree = (item.pricingStatus || '').toLowerCase() === 'free';
    // Prefer the API's flag; fall back to the agreed-price statuses for older API builds.
    const countsTowardTotal = typeof item.countsTowardTotal === 'boolean'
      ? item.countsTowardTotal
      : AGREED_PRICE_STATUS_KEYS.includes(statusKey);

    return {
      id: item.externalId,
      name: item.title?.trim() || '-',
      date: this.formatDate(item.createdAtUtc),
      price: item.price,
      isFree,
      statusLabel: item.statusLabel?.trim() || item.status || '',
      statusTone: statusKey === 'completed' ? 'done' : isClosed ? 'closed' : 'open',
      countsTowardTotal,
      isProposed: !countsTowardTotal && !isClosed && !isFree && item.price !== null && item.price !== undefined,
      rating: hasRating ? item.overallRating : null,
      ratingLabel: hasRating ? (item.overallRatingLabel?.trim() || null) : null,
      icon: this.iconFor(item.requestTypeKey),
    };
  }

  private nextPageOf(res: BookingServiceRequestListResponse): number | null {
    if (!res?.data?.length) return null;
    if (typeof res.nextPage === 'number') return res.nextPage > res.page ? res.nextPage : null;
    if (res.nextPage === null) return null;
    return res.page < (res.totalPages ?? 0) ? res.page + 1 : null;
  }

  private formatDate(iso: string | null): string {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    return formatLocalizedDayMonth(iso, lang);
  }

  private iconFor(requestTypeKey: string | null): string {
    const key = (requestTypeKey || '').toLowerCase();
    if (key.includes('laundry')) return 'wash-machine';
    if (key.includes('towel')) return 'bath';
    if (key.includes('clean')) return 'wash';
    if (key.includes('problem')) return 'alert-triangle';
    if (key.includes('maint')) return 'tool';
    if (key.includes('food') || key.includes('meal') || key.includes('kitchen')) return 'tools-kitchen-2';
    if (key.includes('drink') || key.includes('beverage')) return 'cup';
    return 'clipboard-list';
  }
}
