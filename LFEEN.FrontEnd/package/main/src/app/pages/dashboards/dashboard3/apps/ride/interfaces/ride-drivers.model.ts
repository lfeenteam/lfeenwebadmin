/**
 * TAS-3518: Lfeen Ride captain review (admin relay api/admin/ride/drivers, guide attached to the
 * task). Shapes follow the guide; the list row shape is not in the guide, so it is read leniently
 * (utils/ride-drivers-normalize.ts) into RideDriverListItem.
 */

import { RideDriverMismatchSummary } from './ride-trip-mismatch.model';

/** A captain's registration status (statusKey). `closed` = the captain deleted their account. */
export type RideDriverStatus = 'onboarding' | 'pending_review' | 'approved' | 'rejected' | 'suspended' | 'closed';

/**
 * The list's `status` filter: a status, captains with a renewal waiting (any status), captains
 * with a car change waiting (TAS-3560, approved captains), or all.
 */
export type RideDriverFilter = RideDriverStatus | 'renewal_pending' | 'vehicle_change_pending' | 'all';

/** The two views of the one sidebar entry (ride-drivers). */
export type RideDriversView = 'approvals' | 'captains';

export const RIDE_DRIVERS_VIEWS: Record<RideDriversView, readonly RideDriverFilter[]> = {
  approvals: ['pending_review', 'rejected', 'renewal_pending', 'vehicle_change_pending', 'onboarding'],
  captains: ['all', 'approved', 'suspended', 'closed'],
};

/** The tab each view opens on (no ?status= in the URL); «الكل» is shown first but isn't the default. */
export const RIDE_DRIVERS_DEFAULT_FILTER: Record<RideDriversView, RideDriverFilter> = {
  approvals: 'pending_review',
  captains: 'approved',
};

export const RIDE_DRIVERS_PAGE_SIZE = 20;

/** BUG-5261: the relay's longest `search` (name or plate); longer answers 400 VALIDATION_ERROR. */
export const RIDE_DRIVERS_SEARCH_MAX = 100;

/** Reason rules (reject / suspend / reject a document / reject a renewal). */
export const RIDE_REASON_MAX = 500;

/** Document types, grouped the way the review page shows them. Unknown types go to "other". */
export const RIDE_DOCUMENT_GROUPS: ReadonlyArray<{ key: 'captain' | 'vehicleDocs' | 'photos'; types: readonly string[] }> = [
  { key: 'captain', types: ['driving_license', 'personal_photo'] },
  { key: 'vehicleDocs', types: ['vehicle_insurance', 'vehicle_registration', 'vehicle_inspection'] },
  { key: 'photos', types: ['vehicle_front', 'vehicle_side', 'vehicle_back', 'vehicle_interior'] },
];

export type RideStepProblem = 'missing' | 'expired' | 'rejected' | 'not_verified';

export interface RideDriverStep {
  key: string;
  done: boolean;
  problem: RideStepProblem | null;
}

export interface RideDriverRenewal {
  status: 'pending' | 'rejected';
  expiresOn: string | null;
  rejectionReason: string | null;
  /** The renewed copy's own details, for the side-by-side comparison. */
  number: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedAtUtc: string | null;
}

export interface RideDriverDocument {
  type: string;
  number: string | null;
  expiresOn: string | null;
  isExpired: boolean;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedAtUtc: string | null;
  isRejected: boolean;
  rejectionReason: string | null;
  rejectedAtUtc: string | null;
  expiresInDays: number | null;
  expiresSoon: boolean;
  renewal: RideDriverRenewal | null;
}

export interface RideDriverVehicle {
  plateNumber: string | null;
  make: string | null;
  model: string | null;
  color: string | null;
  year: number | null;
  /** TAS-3536: the car's category (DriverVehicles.CategoryId). null = not chosen: no trips. */
  categoryKey: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
}

/**
 * TAS-3536: up to this many active categories show as cards in the review; more show as a
 * drop-down list.
 */
export const RIDE_CATEGORY_CARDS_MAX = 4;

/**
 * TAS-3565 (C-020): a captain has up to this many cars; one of them is the active car they drive
 * (its category is the one dispatch reads).
 */
export const RIDE_MAX_CARS = 3;

/** Why a car can't become the active one: an expired document, no category, or a request on it. */
export type RideCarIneligibility = 'documents_expired' | 'category_missing' | 'change_pending' | string;

/** The car's insurance as Ride sums it up (the same states as C-056). */
export type RideCarInsuranceStatus = 'valid' | 'expires_soon' | 'expired' | 'missing' | string;

export interface RideCarInsurance {
  status: RideCarInsuranceStatus;
  expiresOn: string | null;
  expiresInDays: number | null;
}

/** TAS-3565: one of the captain's cars (the detail's `cars`, oldest first). */
export interface RideDriverCar {
  id: string;
  vehicle: RideDriverVehicle;
  /** The car the captain drives now. */
  isActive: boolean;
  /** Could become the active car (other cars only). */
  canChoose: boolean;
  cannotChooseReason: RideCarIneligibility | null;
  canRemove: boolean;
  seats: number | null;
  insurance: RideCarInsurance | null;
  photoCount: number | null;
  /** The car's photos and documents, opened through …/vehicles/{id}/documents/{type}/file. */
  documents: RideDriverDocument[];
}

/**
 * TAS-3560 (C-056): an approved captain's request to edit their car or replace it with another.
 * The detail's `vehicleChange` has the same shape as the driver app's `change`. `edit` starts
 * from the current car's data (all five fields filled); `replace` is a different car with every
 * file. The current car and its documents stay as they are until the decision.
 *
 * TAS-3565 (C-020): `add` brings a new car next to the others (vehicleId = null); an edit or a
 * replacement names the car it is on (vehicleId; absent = the active car, as before).
 */
export type RideVehicleChangeKind = 'edit' | 'replace' | 'add' | string;
export type RideVehicleChangeStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'cancelled' | string;

/** A car's own photos and documents: the only types a car change can carry. */
export const RIDE_VEHICLE_FILE_TYPES: readonly string[] = [
  'vehicle_insurance', 'vehicle_registration', 'vehicle_inspection',
  'vehicle_front', 'vehicle_side', 'vehicle_back', 'vehicle_interior',
];

export interface RideVehicleChangeFile {
  type: string;
  contentType: string | null;
  sizeBytes: number | null;
  /** Documents only (yyyy-MM-dd); null for photos. */
  expiresOn: string | null;
  uploadedAtUtc: string | null;
}

export interface RideVehicleChange {
  id: string | null;
  kind: RideVehicleChangeKind;
  /** TAS-3565: the car the request is on; null for an add, or when the relay does not say (= the active car). */
  vehicleId: string | null;
  status: RideVehicleChangeStatus;
  plateNumber: string | null;
  make: string | null;
  model: string | null;
  color: string | null;
  year: number | null;
  files: RideVehicleChangeFile[];
  rejectionReason: string | null;
  createdAtUtc: string | null;
  submittedAtUtc: string | null;
  decidedAtUtc: string | null;
}

export interface RideDriverDecision {
  action: string;
  documentType: string | null;
  /** set_vehicle_category: the category chosen. */
  categoryKey: string | null;
  reason: string | null;
  reviewedBy: string | null;
  statusBefore: string | null;
  statusAfter: string | null;
  decidedAtUtc: string | null;
}

export interface RideDriverDetail {
  driverId: string;
  /** Arabic name first (nameAr), else any name. */
  name: string;
  /** The English name when the relay sends one (shown on the English page). */
  nameEn: string | null;
  /** Identity confirmed through Nafath (Core). null = not given. */
  isVerified: boolean | null;
  statusKey: string;
  /**
   * BUG-5289: the captain's Lfeen account state in Core ("Active" | "Blocked" | "Deleted"); null /
   * absent = not given. A Blocked / Deleted account turns statusKey into `account_inactive`.
   */
  accountStatus?: string | null;
  nextStep: string | null;
  /** registration.status.canTakeTrips: allowed to take trips (not "online now"). null = not given. */
  canTakeTrips: boolean | null;
  /** registration.status.statusChangedAtUtc. */
  statusChangedAtUtc: string | null;
  steps: RideDriverStep[];
  documents: RideDriverDocument[];
  vehicle: RideDriverVehicle | null;
  /** How many cars the captain has (cars[]); null when the relay does not send the list. */
  carsCount: number | null;
  /** TAS-3565: every car of the captain, oldest first; empty when the relay does not send the list. */
  cars: RideDriverCar[];
  /** A car change waits for review (vehicleChange in pending_review). */
  vehicleChangePending: boolean;
  /** TAS-3560: the car change as the relay sends it (any status); null when there is none. */
  vehicleChange: RideVehicleChange | null;
  /** Newest first, up to 50. Admin only. */
  decisions: RideDriverDecision[];
  /**
   * TAS-3734: riders' "car or captain does not match" reports in the last 30 days. Missing (older
   * relay) or null: the page shows no summary.
   */
  mismatchReports?: RideDriverMismatchSummary | null;
}

export interface RideDriverListItem {
  driverId: string;
  /** Any name we have (Arabic first); the page shows nameAr / nameEn by its language. */
  name: string;
  nameAr: string | null;
  nameEn: string | null;
  /** Identity confirmed through Nafath (relay: identityVerified). null = not given. */
  identityVerified: boolean | null;
  statusKey: string;
  /** BUG-5289: Core's account state when the list sends it (see RideDriverDetail.accountStatus). */
  accountStatus?: string | null;
  plateNumber: string | null;
  vehicleLabel: string | null;
  /** When the row was submitted / last changed, if the list gives it. */
  atUtc: string | null;
  renewalPending: boolean;
  /** The captain's city as a zone code (relay: cityZoneCode, e.g. riyadh); null = not given. */
  cityZoneCode: string | null;
  /** How complete the documents are, 0–100 (relay: documentsCompletionPercent); null = not given. */
  documentsPercent: number | null;
  /**
   * TAS-3849: the rest of the row, as the relay sends it since REL-0957. Each one is null when an
   * older relay leaves it out; the page then hides the column instead of showing it empty.
   */
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehicleYear: number | null;
  categoryKey: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  /** The tracked documents (licence + car papers) summed up, from the nearest expiry (30-day window). */
  documentsStatus: RideDocumentsStatus | null;
  nearestExpiryDocType: string | null;
  nearestExpiresOn: string | null;
  /** Days left on the nearest document; negative = expired that many days ago. */
  nearestExpiresInDays: number | null;
  /** From Core (relay: phone), possibly masked; shown as sent. */
  phone: string | null;
  /** Connection for every captain (relay: availabilityKey); null = not given (drivers/live is used). */
  availability: RideDriverAvailability | null;
  rating: number | null;
  tripCount: number | null;
  /**
   * TAS-4157 (optional; null when it doesn't apply): when the request itself was sent
   * (statusChangedAtUtc is the captain's own change — for an approved captain, his approval),
   * the document sent for renewal and when its current copy expires, why a request was sent back,
   * and the car asked for.
   */
  requestSubmittedAtUtc?: string | null;
  renewalDocType?: string | null;
  /** The current (pre-renewal) copy's expiry date (yyyy-MM-dd), not the new one's. */
  renewalCurrentExpiresOn?: string | null;
  returnReason?: string | null;
  newVehicle?: RideRequestedVehicle | null;
}

/** TAS-4157: the car a vehicle request asks for (edit the current one, replace it, or add another). */
export interface RideRequestedVehicle {
  kind: 'edit' | 'replace' | 'add' | null;
  label: string | null;
  plateNumber?: string | null;
}

/** TAS-3849: documentsStatus, and the list's `documents` filter. */
export const RIDE_DOCUMENTS_STATUSES = ['valid', 'expiring', 'expired'] as const;
export type RideDocumentsStatus = (typeof RIDE_DOCUMENTS_STATUSES)[number];

export type RideDriverAvailability = 'online' | 'busy' | 'offline';

/**
 * TAS-3849: GET api/admin/ride/drivers/summary — the captains page's cards. Every number is null
 * when the relay leaves it out (the card then hides).
 */
export interface RideDriversSummary {
  statusCounts: Partial<Record<string, number>>;
  approvedThisMonth: number | null;
  documentsExpiringIn30Days: number | null;
  documentsExpiringIn7Days: number | null;
  documentsExpired: number | null;
  vehicleChangePending: number | null;
  renewalPending: number | null;
}

export interface RideDriverPage {
  items: RideDriverListItem[];
  /** null when the list does not say how many there are. */
  totalCount: number | null;
  pageNumber: number;
  pageSize: number;
  /** Every status's count, when the relay sends them with the list (asked of the backend); else null. */
  counts: Partial<Record<string, number>> | null;
}

export interface RideDriversQuery {
  status: RideDriverFilter;
  search: string;
  pageNumber: number;
  pageSize: number;
  /** TAS-3849: a Ride service zone code (the relay's `city` parameter); empty/absent = every zone. */
  zone?: string | null;
  /** TAS-3849: a vehicle category key (`category`). */
  category?: string | null;
  /** TAS-3849: the documents' state (`documents`). */
  documents?: RideDocumentsStatus | null;
}

export interface RideDriversServiceStatus {
  enabled: boolean;
}
