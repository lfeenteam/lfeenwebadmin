export type BookingApiStatus =
  | 'Blocked'
  | 'Cancelled'
  | 'Expired'
  | 'NoShow'
  | 'Completed'
  | 'AwaitingCheckOut'
  // Confirmed, but the unit still holds a guest who hasn't checked out (BUG-4585).
  | 'AwaitingPreviousGuestCheckOut'
  | 'CheckedIn'
  | 'AwaitingCheckIn'
  | 'AwaitingCustomerAcknowledgement'
  | 'Confirmed'
  | 'Pending'
  | 'OnHold'
  // An OnHold booking waiting for the guest's payment (displayStatus stays OnHold) — BUG-5321.
  | 'AwaitingPayment'
  | 'Unconfirmed'
  | 'Unknown';

export type BookingStatus =
  | 'blocked'
  | 'cancelled'
  | 'expired'
  | 'no_show'
  | 'completed'
  | 'awaiting_checkout'
  | 'awaiting_previous_checkout'
  | 'checked_in'
  | 'awaiting_checkin'
  | 'awaiting_ack'
  | 'confirmed'
  | 'pending'
  | 'on_hold'
  | 'awaiting_payment'
  | 'unconfirmed'
  | 'unknown';

export type BookingOrigin = 'ClientPortal' | 'Merchant';

export interface Booking {
  id: string;
  bookingNumber: string;
  client: { name: string; phone: string; initials: string; colorIndex: number };
  unit: { id: number | null; name: string; propertyId: number | null; property: string; location: string };
  checkIn: Date | null;
  checkOut: Date | null;
  amount: number;
  status: BookingStatus;
  isClientPortalBooking: boolean;
  // Precomputed once at map time so the row template holds no method calls.
  checkInLabel: string;
  checkOutLabel: string;
  amountLabel: string;
  statusLabel: string;
  canModify: boolean;
  /** Still "awaiting check-in" although its check-in day (Riyadh) is already past (BUG-3223). */
  isOverdueArrival: boolean;
}

export interface BookingUnitOption {
  id: number;
  name: string;
  propertyId: number;
}

/** One page of a server-side published-unit search. */
export interface PublishedUnitsPage {
  items: BookingUnitOption[];
  totalCount: number;
  page: number;
  hasMore: boolean;
}

/** POST change-unit result — the booking is repriced at the new unit's rate. */
export interface ChangeBookingUnitResult {
  bookingId: string;
  bookingNumber: string;
  oldUnitId: number;
  newUnitId: number;
  changedAtUtc: string;
  oldTotalPrice: number | null;
  newTotalPrice: number | null;
  // newTotalPrice − oldTotalPrice; negative when the new unit is cheaper.
  priceDifference: number | null;
  currencyCode: string | null;
  /**
   * The guest is staying and the access code / smart lock couldn't follow them to the new unit:
   * the host has to resend the access (BUG-1569). Missing on an older API.
   */
  accessResendRequired?: boolean | null;
}

export interface BookingApiItem {
  bookingId: string;
  bookingNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  unitId: number | null;
  unitName: string | null;
  propertyId: number | null;
  propertyName: string | null;
  city: string | null;
  checkIn: string | null;
  checkOut: string | null;
  amount: number;
  currencyCode: string | null;
  displayStatus: string;
  displayStatusKey: BookingApiStatus;
  displayStatusLabel: string;
  createdAtUtc: string;
  isClientPortalBooking: boolean;
}

export interface BookingCompanion {
  id: string;
  name: string | null;
  phoneNumber: string | null;
  relationshipType: string | null;
}

export interface BookingDetailApiItem {
  bookingId: string;
  bookingNumber: string;
  customerName: string | null;
  customerPhone: string | null;
  companions: BookingCompanion[] | null;
  unitId: number | null;
  unitNumber: string | null;
  unitTypeName: string | null;
  unitTypeIconKey?: string | null;
  unitTypeIconUrl?: string | null;
  propertyId: number | null;
  propertyName: string | null;
  city: string | null;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  checkedInAtUtc: string | null;
  checkedOutAtUtc: string | null;
  displayStatus: string;
  displayStatusKey: string;
  displayStatusLabel: string;
  createdAtUtc: string;
  // ── Added with BUG-4181; all missing on an older API ──
  /** When an OnHold booking expires if nothing is paid; null for other statuses. */
  holdExpiresAtUtc?: string | null;
  /** The OnHold booking is kept past its expiry because gateway money is still being settled (BUG-3179). */
  holdKeptByPayment?: boolean | null;
  /** Server text saying which payment keeps it; may be null even when holdKeptByPayment is true. */
  holdKeptReason?: string | null;
  adultCount?: number | null;
  childrenCount?: number | null;
  // ── Added with TAS-3641 (REL-0917); missing on an older API ──
  /** The arrival time the guest picked at checkout; null when none was picked. */
  expectedArrival?: BookingExpectedArrival | null;
  /** The occasion the guest picked at checkout; null when none was picked. */
  stayOccasion?: BookingStayOccasion | null;
}

/** Same shape the host gets for the booking (core: Booking.ExpectedArrivalAt). */
export interface BookingExpectedArrival {
  /** yyyy-MM-dd */
  date?: string | null;
  /** HH:mm */
  time?: string | null;
  /** Arrives after 12 at night, on the day after check-in. */
  isAfterMidnight?: boolean | null;
  label?: string | null;
}

/** Same shape the host gets for the booking (core: BookingStayOccasion). */
export interface BookingStayOccasion {
  key: 'Birthday' | 'Anniversary' | 'Honeymoon' | 'Graduation' | 'Other' | string;
  /** In the request language. */
  label?: string | null;
  labelAr?: string | null;
  labelEn?: string | null;
}

export interface BookingFinancialSummary {
  bookingId: string;
  bookingNumber: string;
  currencyCode: string;
  pricePerNight: number;
  nights: number;
  /** Rent for the nights only (nights × price per night). */
  baseRentAmount?: number;
  /** Fees added to the booking after it was made (e.g. early check-in). */
  additionalFeesAmount?: number;
  /**
   * Live booking since REL-0925 (BUG-4648): the real discount (coupon / offer), sent next to
   * additionalFeesAmount. Closed booking, or an older API: how far the total falls below the base
   * rent (a cancellation / no-show that waived the nights; before REL-0925 also an early checkout).
   */
  discountAmount?: number;
  /**
   * Before REL-0925: "EarlyCheckout" when part of discountAmount was waived by an early-checkout
   * settlement. Since REL-0925 (BUG-4648) always null, as the early checkout is sent on its own.
   */
  discountReason?: string | null;
  /**
   * Nights waived by the early-checkout settlement (unused nights). Before REL-0925 it was part of
   * discountAmount (with discountReason "EarlyCheckout"); since REL-0925 it is separate:
   * total = base − discount + fees − earlyCheckoutReductionAmount.
   */
  earlyCheckoutReductionAmount?: number | null;
  /**
   * BUG-4648: what is left of the total once the known lines are taken out (e.g. an extension at
   * another rate, or a charge not kept as a stay-service item). Positive or negative; null when
   * under 0.01. The API does not say where it comes from, so it is shown with a neutral label.
   */
  otherAdjustmentsAmount?: number | null;
  /**
   * Total amount due: baseRentAmount − discountAmount + additionalFeesAmount
   * (− earlyCheckoutReductionAmount since REL-0925) (+ otherAdjustmentsAmount since BUG-4648).
   */
  totalRentAmount: number;
  paidRentAmount: number;
  /** Still owed by the guest. Never negative on an up-to-date API (an older one can send < 0). */
  remainingRentAmount: number;
  /**
   * Paid above what is due, owed back to the guest. 0 when nothing is owed or the refund
   * was closed without paying (ResolvedWithoutRefund). Missing on an older API.
   */
  refundDueAmount?: number;
  /** False when the unit takes no deposit; the three amounts below are then null. */
  unitHasDeposit: boolean;
  requiredDepositAmount: number | null;
  paidDepositAmount: number | null;
  remainingDepositAmount: number | null;
  /**
   * The booking is closed (cancelled / expired / no-show), so no deposit will be collected
   * and remainingDepositAmount is 0. Missing on an older API.
   */
  depositCollectionClosed?: boolean;
}

export interface BookingServiceRequestApiItem {
  externalId: string;
  bookingId: string;
  bookingNumber: string;
  requestType: string;
  requestTypeKey: string;
  /** Localized by Accept-Language (e.g. «غسيل ملابس»). */
  title: string | null;
  status: string;
  statusKey: string;
  statusLabel: string;
  pricingStatus: string;
  paymentStatus: string;
  unitTaskExternalId: string | null;
  description: string | null;
  guestNote: string | null;
  price: number | null;
  currency: string | null;
  priceNote: string | null;
  unitLabel: string | null;
  propertyName: string | null;
  createdAtUtc: string;
  updatedAtUtc: string | null;
  completedAtUtc: string | null;
  rejectionReason: string | null;
  hasProblem: boolean;
  problemDescription: string | null;
  problemReportedAtUtc: string | null;
  isRated: boolean;
  ratingEase: number | null;
  ratingSpeed: number | null;
  ratingStaff: number | null;
  ratingSatisfaction: number | null;
  ratingNotes: string | null;
  ratedAtUtc: string | null;
  overallRating: number | null;
  overallRatingLabel: string | null;
  /**
   * True only for requests whose price the guest has agreed to (PriceApproved and later).
   * Optional: older API builds don't send it, the services tab then falls back to the status.
   */
  countsTowardTotal?: boolean | null;
}

export interface BookingServiceRequestListResponse {
  data: BookingServiceRequestApiItem[];
  totalCount: number;
  page: number;
  nextPage: number | null;
  totalPages: number;
}

export type BookingActivityLogSource = 'Admin' | 'Merchant' | 'Guest' | 'System';

export interface BookingActivityLogApiItem {
  actionKey: string;
  /** Localized by Accept-Language. */
  label: string;
  /** Both languages, so a language switch needs no refetch (BUG-4181). Missing on an older API. */
  labelAr?: string | null;
  labelEn?: string | null;
  actorName: string | null;
  source: BookingActivityLogSource;
  atUtc: string;
  /**
   * Why the action happened: the reason typed for a cancel / ban / edit, or the payment summary
   * (core: log.Reason ?? Details.Summary). Localized by Accept-Language; null when there is none.
   * Missing on an older API.
   */
  details?: string | null;
  detailsAr?: string | null;
  detailsEn?: string | null;
  // sourceLabel / sourceLabelAr / sourceLabelEn are also sent but not read: the core still
  // tags every audit row and recorded payment as "Merchant" (even guest / system actions).
}

export interface BookingStats {
  totalCount: number;
  confirmedCount: number;
  awaitingArrivalCount: number;
  todayRevenue: number;
  todayRevenueCurrencyCode: string;
}

export interface BookingListResponse {
  data: BookingApiItem[];
  totalCount: number;
  page: number;
  nextPage: number | null;
  totalPages: number;
  stats: BookingStats;
}

export interface BookingQueryParams {
  checkInDate?: string;
  checkOutDate?: string;
  status?: BookingApiStatus;
  origin?: BookingOrigin;
  search?: string;
  pageNumber?: number;
  pageSize?: number;
}

export const BOOKINGS_PAGE_SIZE = 10;

export const BOOKING_STATUS_OPTIONS: { value: BookingApiStatus | 'all'; labelKey: string }[] = [
  { value: 'all',                             labelKey: 'd3.bookings.status.all'          },
  { value: 'Confirmed',                       labelKey: 'd3.bookings.status.confirmed'    },
  { value: 'CheckedIn',                       labelKey: 'd3.bookings.status.checkedIn'    },
  { value: 'AwaitingCheckIn',                 labelKey: 'd3.bookings.status.awaitingCheckin'  },
  { value: 'AwaitingCheckOut',                labelKey: 'd3.bookings.status.awaitingCheckout' },
  { value: 'Completed',                       labelKey: 'd3.bookings.status.completed'    },
  { value: 'Cancelled',                       labelKey: 'd3.bookings.status.cancelled'    },
  { value: 'Pending',                         labelKey: 'd3.bookings.status.pending'      },
  { value: 'Unconfirmed',                     labelKey: 'd3.bookings.status.unconfirmed'  },
  { value: 'OnHold',                          labelKey: 'd3.bookings.status.onHold'       },
  { value: 'AwaitingCustomerAcknowledgement', labelKey: 'd3.bookings.status.awaitingAck'  },
  { value: 'Blocked',                         labelKey: 'd3.bookings.status.blocked'      },
  { value: 'NoShow',                          labelKey: 'd3.bookings.status.noShow'       },
  { value: 'Expired',                         labelKey: 'd3.bookings.status.expired'      },
  { value: 'Unknown',                         labelKey: 'd3.bookings.status.unknown'      },
];

export const BOOKING_ORIGIN_OPTIONS: { value: BookingOrigin | 'all'; labelKey: string }[] = [
  { value: 'all',          labelKey: 'd3.bookings.origin.all'          },
  { value: 'ClientPortal', labelKey: 'd3.bookings.origin.clientPortal' },
  { value: 'Merchant',     labelKey: 'd3.bookings.origin.merchant'     },
];

// ── Admin "Cancel with Full Refund" override (BUG-1302) ─────────────────────

/** Why the policy is overridden. Recorded for the audit trail only — it has no financial effect yet. */
export type BookingFaultClassification = 1 | 2 | 3 | 4;

export const BOOKING_FAULT_CLASSIFICATION_OPTIONS: { value: BookingFaultClassification; labelKey: string }[] = [
  { value: 1, labelKey: 'd3.bookings.cancelBookingDialog.fullRefund.faults.merchantFault'  },
  { value: 2, labelKey: 'd3.bookings.cancelBookingDialog.fullRefund.faults.technicalIssue' },
  { value: 3, labelKey: 'd3.bookings.cancelBookingDialog.fullRefund.faults.forceMajeure'   },
  { value: 4, labelKey: 'd3.bookings.cancelBookingDialog.fullRefund.faults.goodwill'       },
];

/** The backend refuses a full-refund override with a shorter cancellation note. */
export const FULL_REFUND_REASON_MIN_LENGTH = 10;

/** The backend refuses a longer cancellation reason (CANCELLATION_REASON_TOO_LONG, BUG-4094). */
export const CANCEL_REASON_MAX_LENGTH = 500;

/** The backend refuses a longer change-unit reason (CHANGE_UNIT_REASON_TOO_LONG, BUG-4521). */
export const CHANGE_UNIT_REASON_MAX_LENGTH = 500;

/** Separate from the permission that gates a normal cancel. */
export const BOOKING_CANCEL_FULL_REFUND_PERMISSION = 'Bookings.CancelFullRefund';
