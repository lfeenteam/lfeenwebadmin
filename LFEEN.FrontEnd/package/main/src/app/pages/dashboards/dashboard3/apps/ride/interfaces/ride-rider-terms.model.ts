/**
 * TAS-3815: the rider terms of use (R-004, backend TAS-3811) from the admin side. Same shape as the
 * captain terms (TAS-3736): the admin writes a draft (Arabic + English), edits it while it is a
 * draft, publishes it, and sees who accepted it. Publishing makes every rider accept the version on
 * their next trip request; the newest published version is the one in force. A published text
 * never changes.
 *
 * Relay: api/admin/ride/rider-terms (RideTrips.View to read, RideTrips.Manage to write). Unlike the
 * captains, there is no "approved riders" count: any account can be a rider, so the acceptances
 * page has only who accepted.
 */

export const RIDE_RIDER_TERMS_RULES = {
  titleMax: 200,
  bodyMax: 50_000,
  pageSize: 20,
} as const;

/** Writing and publishing need this; reading needs RideTrips.View (the route guard). */
export const RIDE_RIDER_TERMS_WRITE_PERMISSION = 'RideTrips.Manage';

/** One row of the versions list (no text). */
export interface RideRiderTermsSummary {
  version: number;
  titleAr: string;
  titleEn: string;
  isPublished: boolean;
  publishedAtUtc: string | null;
  acceptedCount: number;
}

/** One version with its full text. */
export interface RideRiderTermsDetail extends RideRiderTermsSummary {
  bodyAr: string;
  bodyEn: string;
  createdBy: string | null;
  createdAtUtc: string | null;
}

/** What a new draft and a draft's edit send: all four are required. */
export interface RideRiderTermsBody {
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
}

export type RideRiderTermsField = keyof RideRiderTermsBody;

export interface RideRiderTermsAcceptance {
  /** The rider's id as sent (riderId; userId / id accepted too); null when missing. */
  riderId: string | null;
  riderName: string | null;
  acceptedAtUtc: string | null;
  /** ios / android as sent, lower case; null when missing. */
  platform: string | null;
  appVersion: string | null;
  ipAddress: string | null;
}

export interface RideRiderTermsAcceptancesPage {
  items: RideRiderTermsAcceptance[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
}
