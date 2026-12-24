// GET /api/admin/search (TAS-2999) — the header's global search.
// Response: { success, data: { <type>: { total, items } | null } }. A type is null when the
// admin lacks its permission; phones / national ids arrive already masked ("050•••4567").

/**
 * sessionStorage key of the admin's recent searches. Lives here (not in AdminSearchService)
 * so LoginService can clear it on logout without importing the search service (BUG-3735).
 */
export const ADMIN_SEARCH_RECENT_KEY = 'd3.globalSearch.recent';

/** Display order of the groups in the search panel (pages come first, from the frontend). */
export const ADMIN_SEARCH_TYPES = [
  'accounts',
  'clients',
  'properties',
  'units',
  'bookings',
  'complaints',
  'cancellationRefunds',
  'contactUsMessages',
  'agreements',
  'platformOffers',
  'employees',
  'settlements',
  'discountCodes',
  // TAS-3677: sent only with platform=ride (search from inside Lfeen Ride); Lfeen's types come back null then.
  'rideTrips',
  'rideDrivers',
] as const;

/** TAS-3677: the types that come from the Ride service (a group may come back `failed`). */
export const RIDE_SEARCH_TYPES: readonly AdminSearchType[] = ['rideTrips', 'rideDrivers'];

export type AdminSearchType = (typeof ADMIN_SEARCH_TYPES)[number];

type Id = string | number;

/** The ids each result opens with — the same ids its page already uses (agreed on the task). */
export interface AdminSearchIds {
  accountId?: Id | null;
  userId?: Id | null;
  /** Property.Id (int), not the ExternalId. */
  buildingId?: Id | null;
  unitId?: Id | null;
  bookingId?: Id | null;
  bookingNumber?: string | null;
  messageId?: Id | null;
  agreementId?: Id | null;
  offerId?: Id | null;
  settlementId?: Id | null;
  /** discountCodes with kind "DiscountCode". */
  codeId?: Id | null;
  /** discountCodes with kind "SubscriptionRequest". */
  requestId?: Id | null;
  /** complaints, with kind "Host" / "Client". */
  complaintId?: Id | null;
  employeeId?: Id | null;
  /** rideTrips (TAS-3677). */
  tripId?: Id | null;
  /** rideDrivers (TAS-3677). */
  driverId?: Id | null;
}

export interface AdminSearchItem {
  title: string;
  subtitle?: string | null;
  /** complaints: "Host" | "Client"; discountCodes: "DiscountCode" | "SubscriptionRequest". */
  kind?: string | null;
  ids: AdminSearchIds;
  /** Optional, shown when the server sends them: a localized status ("مؤكد") and a short date / amount. */
  status?: string | null;
  meta?: string | null;
}

export interface AdminSearchGroup {
  total: number;
  items: AdminSearchItem[];
  /** TAS-3677: the Ride service didn't answer (unlike null, which means no permission). */
  failed?: boolean;
}

export type AdminSearchResult = Partial<Record<AdminSearchType, AdminSearchGroup | null>>;
