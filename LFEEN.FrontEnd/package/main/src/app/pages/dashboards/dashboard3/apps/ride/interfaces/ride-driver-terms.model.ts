/**
 * TAS-3736: the captain terms of service (TAS-3735) from the admin side. The admin writes a draft
 * (Arabic + English), edits it while it is a draft, publishes it, and sees who accepted it.
 * Publishing makes every captain accept the version before going online again; the newest
 * published version is the one in force. A published text never changes.
 *
 * Relay: api/admin/ride/driver-terms (RideDrivers.View to read, RideDrivers.Review to write).
 */

export const RIDE_DRIVER_TERMS_RULES = {
  titleMax: 200,
  bodyMax: 50_000,
  pageSize: 20,
} as const;

/** One row of the versions list (no text). */
export interface RideDriverTermsSummary {
  version: number;
  titleAr: string;
  titleEn: string;
  isPublished: boolean;
  publishedAtUtc: string | null;
  acceptedCount: number;
}

/** One version with its full text. */
export interface RideDriverTermsDetail extends RideDriverTermsSummary {
  bodyAr: string;
  bodyEn: string;
  createdBy: string | null;
  createdAtUtc: string | null;
}

/** What a new draft and a draft's edit send: all four are required. */
export interface RideDriverTermsBody {
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
}

export type RideDriverTermsField = keyof RideDriverTermsBody;
export const RIDE_DRIVER_TERMS_FIELDS: readonly RideDriverTermsField[] = ['titleAr', 'titleEn', 'bodyAr', 'bodyEn'];

export interface RideDriverTermsAcceptance {
  driverId: string;
  driverName: string | null;
  acceptedAtUtc: string | null;
  /** ios / android as sent, lower case; null when missing. */
  platform: string | null;
  appVersion: string | null;
  ipAddress: string | null;
}

export interface RideDriverTermsAcceptancesPage {
  items: RideDriverTermsAcceptance[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
  /** Approved captains on the platform now. */
  approvedDriversCount: number;
  /** Approved captains who have not accepted this very version. */
  notAcceptedCount: number;
}

/** TAS-4145: an approved captain who has not accepted this version yet (…/not-accepted). */
export interface RideDriverTermsPending {
  driverId: string;
  userId: string | null;
  driverName: string | null;
  /** Merged from Core by the relay; null when it has none. */
  phone: string | null;
}

export interface RideDriverTermsPendingPage {
  items: RideDriverTermsPending[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
}
