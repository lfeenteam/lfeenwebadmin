// LFEEN Connect (connected systems) + calendar sync (iCal) — admin API shapes (TAS-2608 / TAS-2609).
// Every date is UTC (`…Utc`); a night's `date` is the property's local yyyy-MM-dd.

export const CONNECT_PERMISSIONS = {
  view: 'connectivitypartners.view',
  manage: 'connectivitypartners.manage',
} as const;

// ── Partners ────────────────────────────────────────────────────────────

export type PartnerStatus = 'Sandbox' | 'Certified' | 'Live' | 'Suspended';
export const PARTNER_STATUSES: PartnerStatus[] = ['Sandbox', 'Certified', 'Live', 'Suspended'];

/** Known scopes, in the order the form shows them. */
export const PARTNER_SCOPES = [
  'properties.read',
  'units.map',
  'availability.write',
  'rates.write',
  'reservations.read',
  'reservations.guest_contact',
] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];
/** Needs a signed data-processing agreement — the form warns about it. */
export const SENSITIVE_SCOPE: PartnerScope = 'reservations.guest_contact';

export interface PartnerCredential {
  id: string;
  clientId: string;
  /** First 10 characters of the secret, so operations can tell keys apart. */
  secretHint: string;
  createdAtUtc: string;
  lastUsedAtUtc: string | null;
  revokedAtUtc: string | null;
}

export interface ConnectivityPartner {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  description: string | null;
  descriptionAr: string | null;
  websiteUrl: string | null;
  logoUrl: string | null;
  contactEmail: string | null;
  status: PartnerStatus;
  allowedScopes: string[];
  webhookUrl: string | null;
  activeConnections: number;
  mappedUnits: number;
  /** Newest first; a revoked one has revokedAtUtc. */
  credentials: PartnerCredential[];
  createdAtUtc: string;
  suspendedAtUtc: string | null;
  suspendedReason: string | null;
}

/** POST body. PUT takes the same fields, each optional (not sent = unchanged, "" link = cleared). */
export interface PartnerBody {
  code?: string;
  name?: string;
  nameAr?: string | null;
  description?: string | null;
  descriptionAr?: string | null;
  websiteUrl?: string | null;
  logoUrl?: string | null;
  contactEmail?: string | null;
  allowedScopes?: string[];
  webhookUrl?: string | null;
  status?: PartnerStatus;
  suspendedReason?: string | null;
  skipCertificationCheck?: boolean;
}

export const PARTNER_LIMITS = {
  codeMin: 2,
  codeMax: 40,
  name: 120,
  description: 1000,
  email: 256,
  url: 500,
  suspendedReason: 500,
} as const;

/** 2–40 chars, lower-case letters, digits and "-", starting with a letter. */
export const PARTNER_CODE_PATTERN = /^[a-z][a-z0-9-]{1,39}$/;

/** Returned once by POST {id}/credentials — the secret is never readable again. */
export interface NewPartnerCredential {
  id: string;
  clientId: string;
  clientSecret: string;
  createdAtUtc: string;
}

// ── Shadow / Live ───────────────────────────────────────────────────────

export type MappingMode = 'Shadow' | 'Live';
export const SHADOW_DAY_OPTIONS = [7, 30, 90] as const;
/** The core always judges Shadow → Live on this many nights (PartnerShadowComparison.DefaultDays), whatever period is shown. */
export const LIVE_CHECK_DAYS = 30;

export interface ShadowNight {
  date: string;
  /** What a guest pays on Lfeen today for that night (tax included); null = not priced. */
  lfeenRate: number | null;
  partnerRate: number | null;
  /** Not null = the partner sent a price that moved too much and waits for the host. */
  heldRate: number | null;
  differencePercent: number | null;
  available: number | null;
  stopSell: boolean;
  minStay: number | null;
}

export interface ShadowComparison {
  mappingId: string;
  unitId: number;
  unitExternalId: string | null;
  unitName: string | null;
  roomId: string | null;
  mode: MappingMode;
  days: number;
  nightsWithPartnerRate: number;
  nightsMissingPartnerRate: number;
  nightsHeld: number;
  nightsClosedByPartner: number;
  averageDifferencePercent: number | null;
  largestDifferencePercent: number | null;
  readyForLive: boolean;
  /** Only filled by GET mappings/{id}/shadow. */
  nights: ShadowNight[] | null;
}

export interface MappingModeBody {
  mode: MappingMode;
  confirmNotReady?: boolean;
  /** Lfeen offers and coupons on top of the partner's price; null = unchanged. */
  lfeenOffersAllowed?: boolean | null;
}

export interface MappingModeResult {
  mappingId: string;
  unitId: number;
  mode: MappingMode;
  liveSinceUtc: string | null;
  lfeenOffersAllowed: boolean;
  shadow: ShadowComparison | null;
}

// ── Certification ───────────────────────────────────────────────────────

export interface CertificationStep {
  key: string;
  title: string;
  automatic: boolean;
  passed: boolean;
  optional: boolean;
  /** English text written for developers; kept for older API builds. Prefer the evidence* fields. */
  evidence: string | null;
  /**
   * A {@link CertificationEvidenceKind}, or a value a later API adds (shown like an older API's step).
   * Null when there's no proof: not passed, manual, or an API build without these fields.
   */
  evidenceKind?: string | null;
  /** A task or event id (GUID), or the partner's ExternalRoomId for `room`. */
  evidenceId?: string | null;
  /** Nights sent — full_sync and range_update. */
  evidenceNights?: number | null;
  /** ISO-8601 UTC ("2026-12-08T09:30:00Z") — used, room and event. */
  evidenceAtUtc?: string | null;
}

export type CertificationEvidenceKind = 'used' | 'room' | 'task' | 'event' | 'noWebhook';

export interface CertificationReport {
  partnerId: string;
  partnerCode: string;
  status: PartnerStatus;
  readyForCertification: boolean;
  steps: CertificationStep[];
}

// ── Calendar feeds (iCal) ───────────────────────────────────────────────

export type CalendarPlatform = 'gathern' | 'airbnb' | 'booking' | 'other';

export interface CalendarFeedHealth {
  platform: CalendarPlatform | string;
  total: number;
  healthy: number;
  failing: number;
  pending: number;
  held: number;
  paused: number;
  /** 0–1: failing out of the feeds being read (paused ones aren't counted). */
  failingShare: number;
  lastSuccessAtUtc: string | null;
  topErrorCode: string | null;
}

/** At or above this share the problem is most likely the platform itself. */
export const CALENDAR_FAILING_ALERT = 0.5;

// ── Channel connections ─────────────────────────────────────────────────

export type ChannelConnectionKind = 'ChannelManager' | 'CalendarSync' | 'DirectConnect';
export const CHANNEL_KINDS: ChannelConnectionKind[] = ['ChannelManager', 'CalendarSync', 'DirectConnect'];

/** The only statuses PUT accepts. */
export type ChannelConnectionStatus = 'Shadow' | 'Active' | 'Paused';
export const CHANNEL_STATUSES: ChannelConnectionStatus[] = ['Shadow', 'Active', 'Paused'];

export interface ChannelConnection {
  id: string;
  accountId: string | null;
  providerCode: string | null;
  kind: ChannelConnectionKind;
  /** null for a channel manager. */
  platform: string | null;
  /** May be null on an older link not re-activated since the update. */
  propertyId: string | number | null;
  environment: string | null;
  externalPropertyId: string | null;
  displayName: string | null;
  status: string;
  publishAvailabilityEnabled: boolean;
  receiveReservationsEnabled: boolean;
  publishRatesEnabled: boolean;
  activeUnitCount: number;
  lastSuccessAtUtc: string | null;
  lastFailureAtUtc: string | null;
  lastError: string | null;
  updatedAtUtc: string | null;
}

export interface ChannelConnectionUpdate {
  status?: ChannelConnectionStatus;
  publishAvailabilityEnabled?: boolean;
  receiveReservationsEnabled?: boolean;
  publishRatesEnabled?: boolean;
  confirmLive?: boolean;
}

export interface RatesSyncResult {
  connections: number;
  requests: number;
  nightsSent: number;
  unchanged: number;
  dryRun: number;
  notPriceable: number;
  failed: number;
}

export interface SyncRatesResponse {
  queued: number;
  result: RatesSyncResult;
}

export interface FullSyncResponse {
  queued: { availabilityQueued: number; availabilityBusy: number; ratesQueued: number };
  availabilityUnits: number;
  rates: SyncRatesResponse | RatesSyncResult | null;
}

export interface RetryReservationsResponse {
  checked: number;
  applied: number;
  stillRefused: number;
  skipped: number;
  failed: number;
}

// ── Channel issues ──────────────────────────────────────────────────────

export const CHANNEL_ISSUE_TYPES = [
  'MappingMissing',
  'ReservationConflict',
  'ReservationMissingData',
  'AvailabilityDrift',
  'StaleEvent',
  'DeadLetter',
  'AuthenticationFailure',
  'PaidButUnitUnavailable',
  'ReservationChangedAfterStay',
  'GuestLockAccessChanged',
  'ListingBanned',
  'CalendarFeedFailing',
  'CalendarFeedMassRemoval',
] as const;

export type ChannelIssueSeverity = 'Low' | 'Medium' | 'High' | 'Critical';
export type ChannelIssueStatus = 'Open' | 'InProgress' | 'Resolved' | 'Dismissed';
/** The list's status filter. */
export type ChannelIssueStatusFilter = 'open' | 'closed' | 'all';
export const CHANNEL_ISSUE_STATUS_FILTERS: ChannelIssueStatusFilter[] = ['open', 'closed', 'all'];

export interface ChannelIssue {
  id: string;
  typeKey: string;
  severityKey: ChannelIssueSeverity | string;
  statusKey: ChannelIssueStatus | string;
  /** English (ops screen) — shown as the detail under our own Arabic type text. */
  title: string | null;
  message: string | null;
  propertyExternalId: string | null;
  propertyNameAr: string | null;
  propertyNameEn: string | null;
  unitExternalId: string | null;
  unitNameAr: string | null;
  unitNameEn: string | null;
  channelName: string | null;
  reservationCode: string | null;
  arrivalDate: string | null;
  departureDate: string | null;
  guestName: string | null;
  bookingId: string | number | null;
  bookingNumber: string | null;
  detectedAtUtc: string | null;
  resolvedAtUtc: string | null;
  resolution: string | null;
  resolvedAutomatically: boolean;
  canResolve: boolean;
  operationsNote: string | null;
  accountId: string | null;
}

export interface ChannelIssuesPage {
  items: ChannelIssue[];
  totalCount: number;
  totalPages: number;
}

export interface ChannelIssuesQuery {
  status: ChannelIssueStatusFilter;
  type: string | null;
  accountId: string | null;
  pageNumber: number;
  pageSize: number;
}

export const ISSUE_RESOLUTION_MAX = 1000;
