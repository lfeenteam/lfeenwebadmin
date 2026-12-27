import { Component, DestroyRef, ElementRef, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, catchError, of, switchMap, tap } from 'rxjs';
import { BookingDetailApiItem, BookingStatus, BookingStayOccasion } from '../../interfaces/booking.model';
import { BookingService } from '../../services/booking.service';
import { BookingFinanceTabComponent } from '../booking-finance-tab/booking-finance-tab.component';
import { BookingServicesTabComponent } from '../booking-services-tab/booking-services-tab.component';
import { BookingLogTabComponent } from '../booking-log-tab/booking-log-tab.component';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { formatLocalizedDateTime } from 'src/app/utils/date-format.util';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CopyService } from '../../../../services/copy.service';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';

type BookingDetailTab =   'details' | 'finance' |  'log' | 'services'  ;

interface BookingDetailView {
  number: string;
  status: BookingStatus;
  guest: {
    initials: string;
    colorIndex: number;
    name: string;
    phone: string;
    companionsCount: number;
    companions: string[];
    /** The API sends the counts at all — an older build doesn't, then the rows are hidden. */
    showCounts: boolean;
    /** null = sent but not recorded (e.g. a booking entered without a client): shown as "—". */
    adults: number | null;
    children: number | null;
  };
  /** Only for an OnHold booking that has hold info; null otherwise. */
  hold: {
    keptByPayment: boolean;
    reason: string | null;
    expiresAt: { date: string; time: string } | null;
  } | null;
  unit: {
    number: string;
    type: string;
    typeIconKey: string | null;
    typeIconUrl: string | null;
    location: string;
  };
  stay: {
    checkInDate: string;
    checkInTime: string;
    checkOutDate: string;
    checkOutTime: string;
    nights: number;
    actualCheckIn: { date: string; time: string } | null;
    actualCheckOut: { date: string; time: string } | null;
  };
  /** What the guest picked at checkout (TAS-3641); each null is shown as "—". */
  guestChoices: {
    expectedArrival: { label: string; afterMidnight: boolean } | null;
    /** Kept with both labels so a language switch with the drawer open shows the right one. */
    occasion: BookingStayOccasion | null;
  };
  dateRangeLabel: string;
}

/** Icon per occasion key; anything else (Other, a new key) gets the generic one. */
const OCCASION_ICONS: Record<string, string> = {
  Birthday: 'gift',
  Anniversary: 'heart',
  Honeymoon: 'moon',
  Graduation: 'confetti',
};

@Component({
  selector: 'app-booking-detail-drawer',
  standalone: true,
  imports: [CommonModule, A11yModule, TablerIconsModule, TranslateModule, BookingFinanceTabComponent, BookingServicesTabComponent, BookingLogTabComponent, CatalogIconComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './booking-detail-drawer.component.html',
  styleUrl: './booking-detail-drawer.component.scss'
})
export class BookingDetailDrawerComponent implements OnChanges, OnDestroy {
  private readonly copier = inject(CopyService);
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private destroyRef = inject(DestroyRef);

  @Input() open = false;
  @Input() bookingId: string | null = null;
  @Output() closed = new EventEmitter<void>();

  activeDetailTab: BookingDetailTab = 'details';
  // Tabs are kept in the DOM (hidden) once first opened so switching back and
  // forth doesn't re-fetch each child every time.
  visitedTabs: Record<BookingDetailTab, boolean> = { details: true, finance: false, log: false, services: false };

  loading = false;
  loadError = false;
  bookingDetail: BookingDetailView | null = null;

  private scrollLocked = false;
  // switchMap on this stream so re-opening the drawer for another booking
  // cancels any still-in-flight request for the previous one.
  private detailRequest$ = new Subject<string>();

  constructor() {
    this.detailRequest$
      .pipe(
        tap(() => {
          this.loading = true;
          this.loadError = false;
          this.bookingDetail = null;
        }),
        switchMap(id => this.bookingService.getBookingDetail(id).pipe(
          catchError(() => {
            this.loadError = true;
            return of(null);
          }),
        )),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(item => {
        if (item) {
          try {
            this.bookingDetail = this.mapDetail(item);
          } catch {
            this.loadError = true;
          }
        }
        this.loading = false;
      });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open']?.currentValue === true) {
      this.activeDetailTab = 'details';
      this.visitedTabs = { details: true, finance: false, log: false, services: false };
    }

    if (changes['open']) {
      this.setBodyScrollLock(this.open);
    }

    if (this.open && this.bookingId) {
      this.fetchBookingDetail(this.bookingId);
    } else if (changes['open']?.currentValue === true && !this.bookingId) {
      this.bookingDetail = null;
      this.loadError = true;
    }
  }

  ngOnDestroy(): void {
    this.setBodyScrollLock(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.open) this.close();
  }

  setDetailTab(tab: BookingDetailTab): void {
    const changed = tab !== this.activeDetailTab;
    this.activeDetailTab = tab;
    this.visitedTabs[tab] = true;
    if (changed) this.showNewTabFromTop();
  }

  @ViewChild('bdScroll') private bdScroll?: ElementRef<HTMLElement>;
  @ViewChild('bdSummary') private bdSummary?: ElementRef<HTMLElement>;

  /**
   * Phones / short screens (BUG-4547): the summary and the tab content scroll together under
   * the stuck tabs. Scrolled down into one tab, the next one would open halfway down, so go
   * back to just under the summary (the tabs stay where they are). On wide screens
   * .bd-scroll itself never scrolls (scrollTop stays 0) and nothing changes.
   */
  private showNewTabFromTop(): void {
    const scroller = this.bdScroll?.nativeElement;
    const summary = this.bdSummary?.nativeElement;
    if (!scroller || !summary) return;
    const tabsTop = summary.offsetHeight;
    if (scroller.scrollTop > tabsTop) scroller.scrollTop = tabsTop;
  }

  close(): void {
    this.closed.emit();
  }

  /** Header "copy" button: puts the booking number on the clipboard and shows a tick briefly. */
  numberCopied = false;
  private copiedTimer?: ReturnType<typeof setTimeout>;

  copyNumber(): void {
    const number = this.bookingDetail?.number;
    if (!this.copier.copy(number)) return;
    this.numberCopied = true;
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => (this.numberCopied = false), 1400);
  }

  private setBodyScrollLock(lock: boolean): void {
    if (lock === this.scrollLocked) return;
    this.scrollLocked = lock;
    document.body.style.overflow = lock ? 'hidden' : '';
  }

  statusLabel(status: BookingStatus): string {
    const map: Record<BookingStatus, string> = {
      blocked:           'd3.bookings.status.blocked',
      cancelled:         'd3.bookings.status.cancelled',
      expired:           'd3.bookings.status.expired',
      no_show:           'd3.bookings.status.noShow',
      completed:         'd3.bookings.status.completed',
      awaiting_checkout: 'd3.bookings.status.awaitingCheckout',
      awaiting_previous_checkout: 'd3.bookings.status.awaitingPreviousCheckout',
      checked_in:       'd3.bookings.status.checkedIn',
      awaiting_checkin:  'd3.bookings.status.awaitingCheckin',
      awaiting_ack:      'd3.bookings.status.awaitingAck',
      confirmed:         'd3.bookings.status.confirmed',
      pending:           'd3.bookings.status.pending',
      on_hold:           'd3.bookings.status.onHold',
      unconfirmed:       'd3.bookings.status.unconfirmed',
      unknown:           'd3.bookings.status.unknown',
    };
    return this.translate.instant(map[status]);
  }

  private fetchBookingDetail(bookingId: string): void {
    this.detailRequest$.next(bookingId);
  }

  private mapDetail(item: BookingDetailApiItem): BookingDetailView {
    const checkIn = this.formatDateParts(item.checkIn);
    const checkOut = this.formatDateParts(item.checkOut);
    const actualCheckIn = this.formatDateParts(item.checkedInAtUtc);
    const actualCheckOut = this.formatDateParts(item.checkedOutAtUtc);
    const separator = this.translate.currentLang === 'ar' ? '، ' : ', ';
    const location = [item.propertyName?.trim(), item.city?.trim()].filter(Boolean).join(separator);
    const companions: string[] = (item.companions ?? [])
      .map(c => c.name?.trim())
      .filter((name): name is string => !!name);
    const status = this.bookingService.mapStatus(item.displayStatusKey);

    return {
      // Bare number: the template adds the "#" and the copy button copies it as is.
      number: item.bookingNumber?.toString().trim() ?? '',
      status,
      hold: this.mapHold(item, status),
      guest: {
        initials: this.bookingService.getInitials(item.customerName),
        colorIndex: this.bookingService.colorIndexForId(item.bookingId),
        name: item.customerName?.trim() || '-',
        phone: item.customerPhone?.trim() || '-',
        companionsCount: companions.length,
        companions,
        showCounts: 'adultCount' in item || 'childrenCount' in item,
        adults: typeof item.adultCount === 'number' ? item.adultCount : null,
        children: typeof item.childrenCount === 'number' ? item.childrenCount : null,
      },
      unit: {
        number: item.unitNumber?.trim() || '-',
        type: item.unitTypeName?.trim() || '-',
        typeIconKey: item.unitTypeIconKey ?? null,
        typeIconUrl: item.unitTypeIconUrl ?? null,
        location: location || '-',
      },
      stay: {
        checkInDate: checkIn?.date ?? '-',
        checkInTime: checkIn?.time ?? '-',
        checkOutDate: checkOut?.date ?? '-',
        checkOutTime: checkOut?.time ?? '-',
        nights: item.nights ?? 0,
        actualCheckIn,
        actualCheckOut,
      },
      guestChoices: {
        expectedArrival: this.mapExpectedArrival(item.expectedArrival),
        occasion: this.mapOccasion(item.stayOccasion),
      },
      dateRangeLabel: checkIn && checkOut ? `${checkIn.date} — ${checkOut.date}` : '-',
    };
  }

  /**
   * Why an OnHold booking is still alive (BUG-4181): kept by a payment being settled, or the time
   * it expires. Other statuses, or an older API with neither field, show nothing.
   */
  private mapHold(item: BookingDetailApiItem, status: BookingStatus): BookingDetailView['hold'] {
    if (status !== 'on_hold') return null;
    const keptByPayment = item.holdKeptByPayment === true;
    const expiresAt = this.formatDateParts(item.holdExpiresAtUtc ?? null);
    if (!keptByPayment && !expiresAt) return null;
    return { keptByPayment, reason: item.holdKeptReason?.trim() || null, expiresAt };
  }

  /** The guest's expected arrival, as the host shows it: the label (or the bare time); nothing to show → null. */
  private mapExpectedArrival(value: unknown): BookingDetailView['guestChoices']['expectedArrival'] {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const text = (field: unknown) => (typeof field === 'string' ? field.trim() : '');
    const label = text(raw['label']) || text(raw['time']);
    if (!label) return null;
    return { label, afterMidnight: raw['isAfterMidnight'] === true };
  }

  /** The guest's occasion; null when it has no text at all to show. */
  private mapOccasion(value: unknown): BookingStayOccasion | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const text = (field: unknown) => (typeof field === 'string' ? field.trim() : '');
    const occasion: BookingStayOccasion = {
      key: text(raw['key']),
      label: text(raw['label']) || null,
      labelAr: text(raw['labelAr']) || null,
      labelEn: text(raw['labelEn']) || null,
    };
    return occasion.label || occasion.labelAr || occasion.labelEn || occasion.key ? occasion : null;
  }

  /** The occasion in the current language, then the other one, then the server label, then the raw key. */
  occasionText(occasion: BookingStayOccasion): string {
    const isEnglish = (this.translate.currentLang || this.translate.defaultLang) === 'en';
    const preferred = isEnglish ? [occasion.labelEn, occasion.labelAr] : [occasion.labelAr, occasion.labelEn];
    return [...preferred, occasion.label, occasion.key].find(t => !!t?.trim())?.trim() ?? '';
  }

  occasionIcon(occasion: BookingStayOccasion): string {
    return OCCASION_ICONS[occasion.key] ?? 'sparkles';
  }

  /** Number in the app's digits for the guest-count rows. */
  formatCount(n: number): string {
    return formatAppNumber(n, this.translate.currentLang || this.translate.defaultLang || 'ar');
  }

  private formatDateParts(iso: string | null): { date: string; time: string } | null {
    const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
    return formatLocalizedDateTime(iso, lang);
  }
}
