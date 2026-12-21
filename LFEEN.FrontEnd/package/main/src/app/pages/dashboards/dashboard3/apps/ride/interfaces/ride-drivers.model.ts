/**
 * TAS-3518: Lfeen Ride captain review (admin relay api/admin/ride/drivers, guide attached to the
 * task). Shapes follow the guide; the list row shape is not in the guide, so it is read leniently
 * (utils/ride-drivers-normalize.ts) into RideDriverListItem.
 */

/** A captain's registration status (statusKey). `closed` = the captain deleted their account. */
export type RideDriverStatus = 'onboarding' | 'pending_review' | 'approved' | 'rejected' | 'suspended' | 'closed';

/** The list's `status` filter: a status, captains with a renewal waiting (any status), or all. */
export type RideDriverFilter = RideDriverStatus | 'renewal_pending' | 'all';

/** The two views of the one sidebar entry (ride-drivers). */
export type RideDriversView = 'approvals' | 'captains';

export const RIDE_DRIVERS_VIEWS: Record<RideDriversView, readonly RideDriverFilter[]> = {
  approvals: ['pending_review', 'rejected', 'renewal_pending', 'onboarding'],
  captains: ['approved', 'suspended', 'closed', 'all'],
};

export const RIDE_DRIVERS_PAGE_SIZE = 20;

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
  name: string;
  /** Identity confirmed through Nafath (Core). null = not given. */
  isVerified: boolean | null;
  statusKey: string;
  nextStep: string | null;
  steps: RideDriverStep[];
  documents: RideDriverDocument[];
  vehicle: RideDriverVehicle | null;
  /** Newest first, up to 50. Admin only. */
  decisions: RideDriverDecision[];
}

export interface RideDriverListItem {
  driverId: string;
  name: string;
  statusKey: string;
  plateNumber: string | null;
  vehicleLabel: string | null;
  /** When the row was submitted / last changed, if the list gives it. */
  atUtc: string | null;
  renewalPending: boolean;
}

export interface RideDriverPage {
  items: RideDriverListItem[];
  /** null when the list does not say how many there are. */
  totalCount: number | null;
  pageNumber: number;
  pageSize: number;
}

export interface RideDriversQuery {
  status: RideDriverFilter;
  search: string;
  pageNumber: number;
  pageSize: number;
}

export interface RideDriversServiceStatus {
  enabled: boolean;
}
