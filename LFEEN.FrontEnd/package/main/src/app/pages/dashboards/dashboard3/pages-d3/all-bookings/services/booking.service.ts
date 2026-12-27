import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import { Booking, BookingActivityLogApiItem, BookingApiItem, BookingDetailApiItem, BookingFaultClassification, BookingFinancialSummary, BookingListResponse, BookingQueryParams, BookingServiceRequestListResponse, BookingStatus, ChangeBookingUnitResult, PublishedUnitsPage } from '../interfaces/booking.model';
import { ApproveReviewReportRequest, BlockedWordItem, ReviewReportItem, ReviewTargetField } from '../interfaces/review-report.model';
import { PaginatedUnitResponse } from '../../../interfaces/unit-card.model';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { formatLocalizedDayMonth, parseApiUtc, riyadhCalendarDaysBetween } from 'src/app/utils/date-format.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

const BOOKING_STATUS_LABEL_KEY: Record<BookingStatus, string> = {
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

// Statuses where an admin may still move the booking to another unit or cancel it.
// awaiting_previous_checkout is a confirmed booking whose unit is still occupied (it was
// reported as Confirmed before BUG-4585), so it keeps the same actions.
const MODIFIABLE_STATUSES: ReadonlySet<BookingStatus> =
  new Set<BookingStatus>(['confirmed', 'awaiting_previous_checkout', 'on_hold']);

@Injectable({ providedIn: 'root' })
export class BookingService {
  private http = inject(HttpClient);
  private translate = inject(TranslateService);

  getBookings(params: BookingQueryParams = {}): Observable<BookingListResponse> {
    let httpParams = new HttpParams()
      .set('pageNumber', (params.pageNumber ?? 1).toString())
      .set('pageSize', (params.pageSize ?? 10).toString());

    if (params.checkInDate)  httpParams = httpParams.set('checkInDate', `${params.checkInDate}T00:00:00Z`);
    if (params.checkOutDate) httpParams = httpParams.set('checkOutDate', `${params.checkOutDate}T00:00:00Z`);
    if (params.status)       httpParams = httpParams.set('status', params.status);
    if (params.origin)       httpParams = httpParams.set('origin', params.origin);
    if (params.search)       httpParams = httpParams.set('search', params.search);

    return this.http.get<BookingListResponse>(`${environment.apiBaseUrl}/api/bookings`, { params: httpParams });
  }

  getBookingDetail(bookingId: string): Observable<BookingDetailApiItem> {
    return this.http.get<BookingDetailApiItem>(`${environment.apiBaseUrl}/api/bookings/${bookingId}`);
  }

  getBookingFinancialSummary(bookingId: string): Observable<BookingFinancialSummary> {
    return this.http.get<BookingFinancialSummary>(`${environment.apiBaseUrl}/api/bookings/${bookingId}/financial-summary`);
  }

  getBookingServiceRequests(bookingId: string, page = 1, pageSize = 50): Observable<BookingServiceRequestListResponse> {
    const params = new HttpParams().set('page', page).set('pageSize', pageSize);
    return this.http.get<BookingServiceRequestListResponse>(`${environment.apiBaseUrl}/api/bookings/${bookingId}/service-requests`, { params });
  }

  getBookingActivityLog(bookingId: string): Observable<BookingActivityLogApiItem[]> {
    return this.http.get<BookingActivityLogApiItem[]>(`${environment.apiBaseUrl}/api/bookings/${bookingId}/activity-log`);
  }

  /**
   * One page of published (review status 3 = Approved) units, searched on the server.
   * The API caps pageSize at 100, so callers page through with `page` instead of asking
   * for a bigger page: platform offers (whole platform) and the change-unit dialog
   * (one property, BUG-4205 — a large hotel holds more units than one page).
   */
  searchPublishedUnits(query: {
    search?: string;
    page?: number;
    pageSize?: number;
    propertyId?: number;
  } = {}): Observable<PublishedUnitsPage> {
    const page = query.page ?? 1;
    let params = new HttpParams()
      .set('pageNumber', String(page))
      .set('pageSize', String(query.pageSize ?? 50))
      .set('status', '3')
      .set('newestFirst', 'true');
    if (query.search?.trim()) params = params.set('search', query.search.trim());
    if (query.propertyId != null) params = params.set('propertyId', String(query.propertyId));

    return this.http
      .get<PaginatedUnitResponse>(`${environment.apiBaseUrl}/api/units`, { params })
      .pipe(
        map(res => {
          const items = (res.data ?? []).map(u => ({
            id: u.unitId,
            name: this.buildUnitOptionLabel(u.name, u.unitTypeName, u.apartmentNumberInFloor, u.propertyName),
            propertyId: u.propertyId,
          }));
          const totalCount = res.totalCount ?? items.length;
          const hasMore = res.nextpage != null
            ? res.nextpage > page
            : (res.totalPages ?? page) > page;
          return { items, totalCount, page, hasMore: hasMore && items.length > 0 };
        })
      );
  }

  private buildUnitOptionLabel(
    name: string | null,
    unitTypeName: string,
    apartmentNumberInFloor: number,
    propertyName: string,
  ): string {
    const base = name?.trim() || `${unitTypeName} ${apartmentNumberInFloor}`.trim();
    return propertyName?.trim() ? `${base} - ${propertyName.trim()}` : base;
  }

  /** Null when the API answers without a body (older backends). */
  changeBookingUnit(bookingId: string, newUnitId: number, reason: string): Observable<ChangeBookingUnitResult | null> {
    return this.http
      .post<{ data?: ChangeBookingUnitResult } | ChangeBookingUnitResult | null>(
        `${environment.apiBaseUrl}/api/bookings/${bookingId}/change-unit`,
        { newUnitId, reason },
      )
      .pipe(
        // Accept both the { success, data } envelope and a bare payload.
        map(res => {
          if (!res) return null;
          return 'data' in res && res.data ? res.data : (res as ChangeBookingUnitResult);
        }),
      );
  }

  /**
   * BUG-1302: `fullRefund` forces a 100% refund past the cancellation policy and needs the
   * Bookings.CancelFullRefund permission plus a fault classification. Left out, the request
   * body is exactly what a normal cancel always sent.
   */
  cancelBooking(
    bookingId: string,
    cancellationReason: string,
    override?: { fullRefund: true; faultClassification: BookingFaultClassification },
  ): Observable<void> {
    return this.http.post<void>(`${environment.apiBaseUrl}/api/bookings/${bookingId}/cancel`, {
      cancellationReason,
      ...(override ?? {}),
    });
  }

  // ── Guest review moderation (bare payloads — no { data } envelope) ─────────
  getReviewReports(): Observable<ReviewReportItem[]> {
    return this.http
      .get<ReviewReportItem[]>(`${environment.apiBaseUrl}/api/bookings/reviews/reports`)
      .pipe(map(res => (Array.isArray(res) ? res : [])));
  }

  approveReviewReport(bookingReviewId: number, targetField: ReviewTargetField, blockedWord: string): Observable<boolean> {
    return this.http.post<boolean>(
      `${environment.apiBaseUrl}/api/bookings/reviews/${bookingReviewId}/${targetField}/approve`,
      { blockedWord } satisfies ApproveReviewReportRequest,
    );
  }

  rejectReviewReport(bookingReviewId: number, targetField: ReviewTargetField): Observable<boolean> {
    return this.http.post<boolean>(
      `${environment.apiBaseUrl}/api/bookings/reviews/${bookingReviewId}/${targetField}/reject`,
      null,
    );
  }

  // ── Review blocklist (BUG-2718) ────────────────────────────────────────────
  getBlockedWords(): Observable<BlockedWordItem[]> {
    return this.http
      .get<BlockedWordItem[] | { data?: BlockedWordItem[] } | null>(
        `${environment.apiBaseUrl}/api/bookings/reviews/blocked-words`,
      )
      // Bare array like the rest of review moderation; the { data } envelope is accepted too.
      .pipe(map(res => (Array.isArray(res) ? res : Array.isArray(res?.data) ? res!.data! : [])));
  }

  unblockWord(id: number): Observable<boolean> {
    return this.http.delete<boolean>(`${environment.apiBaseUrl}/api/bookings/reviews/blocked-words/${id}`);
  }

  mapApiItemToBooking(item: BookingApiItem, lang: string): Booking {
    const customerName = item.customerName?.trim() || '-';
    // parseApiUtc reads a zone-less timestamp as UTC (as the labels do), not as browser time.
    const checkIn = parseApiUtc(item.checkIn);
    const checkOut = parseApiUtc(item.checkOut);
    const amount = item.amount ?? 0;
    const status = this.mapStatus(item.displayStatusKey);
    const isClientPortalBooking = item.isClientPortalBooking ?? false;

    return {
      id: item.bookingId,
      bookingNumber: item.bookingNumber || '-',
      client: {
        name: customerName,
        phone: item.customerPhone?.trim() || '-',
        initials: this.getInitials(customerName),
        colorIndex: this.colorIndexForId(item.bookingId),
      },
      unit: {
        id: item.unitId,
        name: item.unitName?.trim() || '-',
        propertyId: item.propertyId ?? null,
        property: item.propertyName?.trim() || '-',
        location: item.city?.trim() || '-',
      },
      checkIn,
      checkOut,
      amount,
      status,
      isClientPortalBooking,
      checkInLabel: formatLocalizedDayMonth(item.checkIn, lang),
      checkOutLabel: formatLocalizedDayMonth(item.checkOut, lang),
      amountLabel: formatSarAmount(amount, lang),
      statusLabel: status ? this.translate.instant(BOOKING_STATUS_LABEL_KEY[status]) : '-',
      canModify: isClientPortalBooking && MODIFIABLE_STATUSES.has(status),
      isOverdueArrival: this.isOverdueArrival(status, item.checkIn),
    };
  }

  /**
   * Awaiting check-in while its check-in day is already behind us, counted in Riyadh
   * calendar days — the same day the "dates" column shows (formatLocalizedDayMonth).
   */
  private isOverdueArrival(status: BookingStatus, checkInIso: string | null | undefined): boolean {
    if (status !== 'awaiting_checkin') return false;
    const checkIn = parseApiUtc(checkInIso);
    return !!checkIn && riyadhCalendarDaysBetween(checkIn) >= 1;
  }

  /** Stable avatar colour bucket (0-4) derived from the booking id, so the same
   *  booking keeps its colour regardless of row position or page. */
  colorIndexForId(id: string | null | undefined): number {
    if (!id) return 0;
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    return hash % 5;
  }

  private static readonly KNOWN_STATUSES: BookingStatus[] = [
    'blocked', 'cancelled', 'expired', 'no_show', 'completed', 'awaiting_checkout',
    'awaiting_previous_checkout', 'checked_in', 'awaiting_checkin', 'awaiting_ack', 'confirmed', 'pending',
    'on_hold', 'unconfirmed', 'unknown',
  ];

  mapStatus(status: string | null | undefined): BookingStatus {
    if (!status) return 'unknown';
    if (BookingService.KNOWN_STATUSES.includes(status as BookingStatus)) {
      return status as BookingStatus;
    }
    const map: Record<string, BookingStatus> = {
      Blocked: 'blocked',
      Cancelled: 'cancelled',
      Expired: 'expired',
      NoShow: 'no_show',
      Completed: 'completed',
      AwaitingCheckOut: 'awaiting_checkout',
      AwaitingPreviousGuestCheckOut: 'awaiting_previous_checkout',
      CheckedIn: 'checked_in',
      AwaitingCheckIn: 'awaiting_checkin',
      AwaitingCustomerAcknowledgement: 'awaiting_ack',
      Confirmed: 'confirmed',
      Pending: 'pending',
      OnHold: 'on_hold',
      Unconfirmed: 'unconfirmed',
      Unknown: 'unknown',
    };
    return map[status] ?? 'unknown';
  }

  getInitials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '-', singleWord: 1 });
  }
}
