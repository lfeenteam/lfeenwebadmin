/**
 * TAS-3674: the four admin screens added from the Figma sections (A-012, A-015, A-019, A-021).
 * A-015 and A-021 still run on local sample data (their shapes are the page's own). A-012 and A-019
 * read the relay since TAS-3728: their shapes follow the Ride API's answers.
 */

// ── A-015 مراقبة التوزيع ─────────────────────────────────────────────────────
// No negotiation here («اقترح سعرك» is TAS-3832): no pricing type column, no counter-offers KPI.

export type RideDispatchOutcome = 'accepted_first' | 'accepted_later' | 'no_driver' | 'rider_cancelled';
export type RideExclusionReason = 'out_of_range' | 'timeout' | 'declined' | 'documents_invalid' | 'category_mismatch';

export interface RideDispatchAttempt {
  tripRef: string;
  zoneCode: string;
  categoryKey: string;
  /** Captains the request was offered to. */
  offersSent: number;
  /** Offer waves (each wave widens the search). */
  waves: number;
  outcome: RideDispatchOutcome;
  /** From the request to the outcome. */
  seconds: number;
  requestedAtUtc: string;
}

export interface RideDispatchMonitor {
  /** 0..1 — accepted by the first captain offered. */
  firstOfferAcceptRate: number;
  avgAssignSeconds: number;
  unassignedToday: number;
  attempts: RideDispatchAttempt[];
  /** Share of all exclusions today, 0..1. */
  exclusions: { reason: RideExclusionReason; share: number }[];
  updatedAtUtc: string;
}

// ── A-012 انتهاء الوثائق (TAS-3728: GET api/admin/ride/document-expiry) ──────

/** The tracked document types (DriverDocumentTypes.Tracked); any other type is a 400 from the API. */
export const RIDE_EXPIRY_DOC_TYPES = ['driving_license', 'vehicle_registration', 'vehicle_insurance', 'vehicle_inspection'] as const;
export type RideExpiryDocType = (typeof RIDE_EXPIRY_DOC_TYPES)[number];

/** A tab is a window: documents expiring on or before today + N days, the expired ones included. */
export type RideExpiryBucket = 'expired' | 'within7' | 'within30';
export const RIDE_EXPIRY_WINDOW_DAYS: Record<RideExpiryBucket, number> = { expired: 0, within7: 7, within30: 30 };

export interface RideExpiryQuery {
  /** 0..90. */
  withinDays: number;
  type?: RideExpiryDocType | null;
  /** A service zone code. */
  city?: string | null;
  pageNumber?: number;
  pageSize?: number;
}

export interface RideExpiringDocument {
  driverId: string;
  driverNameAr: string | null;
  driverNameEn: string | null;
  plateNumber: string | null;
  /** The API's own key; a key the page doesn't know is shown as is. */
  documentTypeKey: string;
  /** yyyy-mm-dd (Riyadh). */
  expiresOn: string;
  /** Negative = expired that many days ago. */
  daysLeft: number;
  isExpired: boolean;
  vehicleId: string | null;
  /** A renewal was uploaded and waits for review. */
  hasPendingRenewal: boolean;
  /** Online or Busy right now. */
  isOnline: boolean;
  cityZoneCode: string | null;
}

export interface RideExpiryPage {
  items: RideExpiringDocument[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  /** Of the whole window (not the page): already expired. */
  expiredCount: number;
  /** Of the whole window: not yet expired. */
  expiringSoonCount: number;
}

// ── A-019 محاكاة سعر رحلة (TAS-3728: GET api/admin/ride/pricing-rules/simulate) ─

export interface RideLatLng { lat: number; lng: number }

export interface RideFareSimulationInput {
  pickup: RideLatLng;
  dropoff: RideLatLng;
  categoryKey: string;
  /**
   * TAS-3994: up to 3 stops between pickup and drop-off, in the order the trip passes them. Sent as
   * stop1… stop3 (lat + lng together), priced by the rider quote's own route and fare. Left out when none,
   * so a trip without stops is the same request as before.
   */
  stops?: RideLatLng[];
}

/** TAS-3994: the API takes stop1… stop3 only (the rider app's own limit). */
export const RIDE_SIM_MAX_STOPS = 3;

/** The pricing, commission and fee rules in force now; nothing is saved (no quote, no trip). */
export interface RideFareSimulation {
  zoneCode: string;
  categoryKey: string;
  distanceMeters: number;
  durationSeconds: number;
  /** The map failed: a straight-line estimate, said so on the page. */
  isRouteEstimate: boolean;
  baseFareHalalas: number;
  distanceHalalas: number;
  timeHalalas: number;
  /** The minimum fare replaced the sum of the three lines. */
  minimumApplied: boolean;
  /** VAT included. */
  fareHalalas: number;
  /** null = no commission rule runs for this zone + category. */
  commissionRuleId: string | null;
  commissionHalalas: number;
  driverNetHalalas: number;
  fareExcludingVatHalalas: number;
  vatHalalas: number;
  /** false = no cancellation / waiting fee rule; every fee figure is then 0. */
  hasFeeRule: boolean;
  cancelFeeHalalas: number;
  cancelFreeMinutes: number;
  waitPerMinuteHalalas: number;
  waitFreeMinutes: number;
  waitMaxMinutes: number;
  feeDriverSharePercent: number;
}

// ── A-021 إعدادات الدفع ──────────────────────────────────────────────────────

export type RidePlatformPaymentKey = 'cash' | 'transfer' | 'card';

export interface RidePaymentSettings {
  methods: Record<RidePlatformPaymentKey, boolean>;
  gateway: {
    name: 'HyperPay';
    connected: boolean;
    mode: 'live' | 'test';
    /** Already masked by the server. */
    entityIdMasked: string;
    lastCheckedAtUtc: string | null;
  };
  updatedAtUtc: string | null;
  updatedBy: string | null;
}
