/**
 * TAS-3674: the four admin screens added from the Figma sections (A-012, A-015, A-019, A-021).
 * The pages run on local sample data for now; the relay paths are known
 * (api/admin/ride/document-expiry, dispatch-monitor, pricing-rules/simulate, payment-settings) but
 * their answers are not read yet, so these shapes are the page's own and get mapped later.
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

// ── A-012 انتهاء الوثائق ─────────────────────────────────────────────────────

export type RideExpiryDocType = 'driving_license' | 'vehicle_registration' | 'vehicle_insurance' | 'national_id';
export type RideExpiryBucket = 'expired' | 'within7' | 'within30';

export interface RideExpiringDocument {
  id: string;
  driverId: string;
  driverName: string;
  zoneCode: string;
  docType: RideExpiryDocType;
  /** yyyy-mm-dd (Riyadh). */
  expiresOn: string;
  lastReminderAtUtc: string | null;
  /** The captain no longer gets new requests (an expired document). */
  blockedForNewRequests: boolean;
  /** The captain sent a renewal that waits for review. */
  renewalPending: boolean;
}

export interface RideDocumentExpiry {
  counts: Record<RideExpiryBucket, number> & { renewalsPending: number };
  items: RideExpiringDocument[];
}

// ── A-019 محاكاة سعر رحلة ────────────────────────────────────────────────────

export interface RidePriceSimulationInput {
  from: string;
  to: string;
  zoneCode: string;
  categoryKey: string;
  /** yyyy-mm-ddThh:mm (Riyadh). */
  at: string;
}

export type RidePriceLineKey = 'baseFare' | 'distance' | 'time' | 'minimumTopUp' | 'airportFee' | 'total' | 'commission';

export interface RidePriceBreakdown {
  version: number;
  lines: Record<RidePriceLineKey, number>;
  commissionRate: number;
}

export interface RidePriceSimulation {
  distanceKm: number;
  durationMin: number;
  published: RidePriceBreakdown;
  /** null = no draft waits; only the published version is shown. */
  draft: RidePriceBreakdown | null;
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
