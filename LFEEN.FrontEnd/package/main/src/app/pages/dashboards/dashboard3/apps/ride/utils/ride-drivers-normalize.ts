import {
  RIDE_DOCUMENTS_STATUSES, RideCarInsurance, RideDriverAvailability, RideDriverCar, RideDriverDecision, RideDriverDetail,
  RideDriverDocument, RideDriverListItem, RideDriverPage, RideDriverRenewal, RideDriverStep, RideDriverVehicle,
  RideDriversServiceStatus, RideDriversSummary, RideRequestedVehicle, RideStepProblem, RideVehicleChange, RideVehicleChangeFile,
} from '../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../interfaces/ride-zones.model';
import { toDriverMismatchSummary } from './ride-trip-mismatch-normalize';

/**
 * TAS-3518: reads the relay's answers into the page's shapes. The guide gives the detail shape
 * but not the list row's, and the relay may wrap answers in { success, data }; so every reader
 * here accepts the usual alternatives and never throws on a missing field.
 */

type Raw = Record<string, any>;

const obj = (v: unknown): Raw | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const str = (...values: unknown[]): string | null => {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  return null;
};
const num = (...values: unknown[]): number | null => {
  for (const v of values) {
    const n = typeof v === 'string' && v.trim() ? Number(v) : v;
    if (typeof n === 'number' && Number.isFinite(n)) return n;
  }
  return null;
};
const bool = (...values: unknown[]): boolean | null => {
  for (const v of values) if (typeof v === 'boolean') return v;
  return null;
};

/**
 * BUG-5289: a captain whose Lfeen account is Blocked / Deleted in Core gets no trips (dispatch
 * takes Active accounts only), whatever their review status says. The backend now answers
 * `account_inactive` for them; an older answer that still says e.g. `approved` is read the same
 * way. `closed` (the captain deleted their Ride profile) keeps its own meaning.
 */
const INACTIVE_ACCOUNTS: readonly string[] = ['blocked', 'deleted'];

export function accountAwareStatusKey(statusKey: string, accountStatus: string | null | undefined): string {
  if (statusKey === 'closed') return statusKey;
  const account = accountStatus?.trim().toLowerCase();
  return account && INACTIVE_ACCOUNTS.includes(account) ? 'account_inactive' : statusKey;
}

/** The status the page names: `account_inactive` reads as blocked, or deleted when Core says Deleted. */
export function driverStatusDisplayKey(statusKey: string, accountStatus: string | null | undefined): string {
  if (statusKey !== 'account_inactive') return statusKey;
  return accountStatus?.trim().toLowerCase() === 'deleted' ? 'account_deleted' : 'account_inactive';
}

/** { success, data } / { data } envelopes → the payload; anything else as is. */
export function unwrap(raw: unknown): unknown {
  const o = obj(raw);
  if (o && 'data' in o && (obj(o['data']) || Array.isArray(o['data'])) && ('success' in o || Object.keys(o).length <= 3)) {
    return o['data'];
  }
  return raw;
}

export function toServiceStatus(raw: unknown): RideDriversServiceStatus {
  const o = obj(unwrap(raw));
  // A 200 without a flag means the relay answered, i.e. the service is there.
  const enabled = bool(o?.['enabled'], o?.['isEnabled'], o?.['configured'], o?.['available']);
  return { enabled: enabled ?? true };
}

export function toDriverPage(raw: unknown, pageNumber: number, pageSize: number): RideDriverPage {
  const payload = unwrap(raw);
  const o = obj(payload);
  const list: unknown[] = Array.isArray(payload)
    ? payload
    : (o?.['items'] ?? o?.['results'] ?? o?.['drivers'] ?? o?.['records'] ?? (Array.isArray(o?.['data']) ? o?.['data'] : null) ?? []) as unknown[];
  const items = (Array.isArray(list) ? list : []).map(toDriverListItem).filter((i): i is RideDriverListItem => !!i);
  const total = num(o?.['totalCount'], o?.['total'], o?.['totalItems'], o?.['totalRecords'], o?.['count']);
  return {
    items,
    totalCount: total ?? (Array.isArray(payload) ? items.length : null),
    pageNumber: num(o?.['pageNumber'], o?.['page']) ?? pageNumber,
    pageSize: num(o?.['pageSize']) ?? pageSize,
    counts: toCounts(o?.['counts'] ?? o?.['statusCounts']),
  };
}

/** { pending_review: 3, … } or [{ status, count }, …] → a status → count map; null if absent. */
function toCounts(raw: unknown): Partial<Record<string, number>> | null {
  const out: Partial<Record<string, number>> = {};
  if (Array.isArray(raw)) {
    for (const row of raw) {
      const o = obj(row);
      const key = str(o?.['status'], o?.['statusKey'], o?.['key']);
      const n = num(o?.['count'], o?.['total']);
      if (key && n !== null) out[key] = n;
    }
  } else {
    for (const [key, value] of Object.entries(obj(raw) ?? {})) {
      const n = num(value);
      if (n !== null) out[key] = n;
    }
  }
  return Object.keys(out).length ? out : null;
}

export function toDriverListItem(raw: unknown): RideDriverListItem | null {
  const o = obj(raw);
  if (!o) return null;
  const core = obj(o['core']) ?? obj(o['user']) ?? obj(o['profile']);
  const reg = obj(o['registration']);
  const status = obj(o['status']) ?? obj(reg?.['status']);
  const vehicle = obj(o['vehicle']) ?? obj(reg?.['vehicle']);
  const id = str(o['driverId'], o['id'], o['driverProfileId'], status?.['driverId']);
  if (!id) return null;
  const docs: unknown[] = Array.isArray(o['documents']) ? o['documents'] : Array.isArray(reg?.['documents']) ? reg!['documents'] : [];
  // The relay sends nameAr / nameEn (TAS-3518, seen on the test site).
  const nameAr = str(o['nameAr'], core?.['nameAr']);
  const nameEn = str(o['nameEn'], core?.['nameEn']);
  const make = str(o['vehicleMake'], o['make'], vehicle?.['make']);
  const model = str(o['vehicleModel'], o['model'], vehicle?.['model']);
  const year = num(o['vehicleYear'], o['year'], vehicle?.['year']);
  const category = obj(o['category']);
  const accountStatus = str(o['accountStatus'], core?.['accountStatus']);
  return {
    driverId: id,
    name: str(nameAr, o['fullName'], o['name'], o['displayName'], o['driverName'], core?.['fullName'], core?.['name'], core?.['displayName'], nameEn) ?? '—',
    nameAr,
    nameEn,
    identityVerified: bool(o['identityVerified'], o['isVerified'], core?.['identityVerified'], core?.['isVerified']),
    statusKey: accountAwareStatusKey(
      str(o['statusKey'], status?.['statusKey'], typeof o['status'] === 'string' ? o['status'] : null) ?? 'unknown',
      accountStatus,
    ),
    accountStatus,
    plateNumber: str(o['plateNumber'], vehicle?.['plateNumber']),
    vehicleLabel: vehicleLabel({ make, model, year }),
    atUtc: str(o['statusChangedAtUtc'], o['submittedAtUtc'], o['submittedAt'], o['updatedAtUtc'], o['lastUpdatedAtUtc'], o['createdAtUtc']),
    renewalPending:
      bool(o['hasPendingRenewal'], o['renewalPending'], o['hasRenewalPending']) ??
      docs.some((d) => obj(obj(d)?.['renewal'])?.['status'] === 'pending'),
    cityZoneCode: str(o['cityZoneCode'], o['zoneCode']),
    documentsPercent: percent(num(o['documentsCompletionPercent'])),
    vehicleMake: make,
    vehicleModel: model,
    vehicleYear: year,
    categoryKey: str(o['categoryKey'], category?.['key'], vehicle?.['categoryKey']),
    categoryNameAr: str(o['categoryNameAr'], category?.['nameAr'], vehicle?.['categoryNameAr']),
    categoryNameEn: str(o['categoryNameEn'], category?.['nameEn'], vehicle?.['categoryNameEn']),
    documentsStatus: oneOf(str(o['documentsStatus']), RIDE_DOCUMENTS_STATUSES),
    nearestExpiryDocType: str(o['nearestExpiryDocType']),
    nearestExpiresOn: str(o['nearestExpiresOn']),
    nearestExpiresInDays: num(o['nearestExpiresInDays']),
    phone: str(o['phone'], o['phoneNumber'], core?.['phone'], core?.['phoneNumber']),
    availability: oneOf(str(o['availabilityKey'], o['availability']), AVAILABILITY),
    rating: num(o['rating'], o['averageRating']),
    tripCount: num(o['tripCount'], o['tripsCount'], o['completedTrips']),
    // TAS-4157: optional; null when absent (the page hides those parts).
    requestSubmittedAtUtc: str(o['requestSubmittedAtUtc']),
    renewalDocType: str(o['renewalDocType']),
    renewalCurrentExpiresOn: str(o['renewalCurrentExpiresOn']),
    returnReason: str(o['returnReason']),
    newVehicle: requestedVehicle(obj(o['newVehicle'])),
  };
}

const AVAILABILITY: readonly RideDriverAvailability[] = ['online', 'busy', 'offline'];

/** The value when it is one of the known ones (lower-cased), else null. */
function oneOf<T extends string>(value: string | null, known: readonly T[]): T | null {
  const v = value?.toLowerCase() as T | undefined;
  return v && known.includes(v) ? v : null;
}

/** TAS-3849: GET drivers/summary → the page's cards; any number the relay leaves out is null. */
export function toDriversSummary(raw: unknown): RideDriversSummary {
  const o = obj(unwrap(raw)) ?? {};
  return {
    statusCounts: toCounts(o['statusCounts'] ?? o['counts']) ?? {},
    approvedThisMonth: num(o['approvedThisMonth']),
    documentsExpiringIn30Days: num(o['documentsExpiringIn30Days']),
    documentsExpiringIn7Days: num(o['documentsExpiringIn7Days']),
    documentsExpired: num(o['documentsExpired']),
    vehicleChangePending: num(o['vehicleChangePending']),
    renewalPending: num(o['renewalPending']),
  };
}

const percent = (n: number | null): number | null => (n === null ? null : Math.min(100, Math.max(0, Math.round(n))));

/** TAS-4157: newVehicle { kind: edit | replace | add, make, model, year, plateNumber }; null when it says nothing. */
function requestedVehicle(v: Raw | null): RideRequestedVehicle | null {
  if (!v) return null;
  const k = str(v['kind'])?.toLowerCase();
  const kind = k === 'edit' || k === 'replace' || k === 'add' ? k : null;
  const label = vehicleLabel({ make: str(v['make']), model: str(v['model']), year: num(v['year']) });
  const plateNumber = str(v['plateNumber']);
  return kind || label || plateNumber ? { kind, label, plateNumber } : null;
}

export function vehicleLabel(v: { make: string | null; model: string | null; year: number | null } | null): string | null {
  if (!v) return null;
  const text = [v.make, v.model, v.year ? String(v.year) : null].filter(Boolean).join(' ');
  return text || null;
}

export function toDriverDetail(raw: unknown, fallbackId: string): RideDriverDetail {
  const o = obj(unwrap(raw)) ?? {};
  const core = obj(o['core']) ?? obj(o['user']) ?? obj(o['profile']) ?? obj(o['coreUser']) ?? {};
  const reg = obj(o['registration']) ?? o;
  const status = obj(reg['status']) ?? obj(o['status']);
  const verification = str(core['verificationStatus'], core['identityStatus']);
  const accountStatus = str(o['accountStatus'], core['accountStatus']);
  const statusKey = accountAwareStatusKey(
    str(status?.['statusKey'], o['statusKey'], typeof o['status'] === 'string' ? o['status'] : null) ?? 'unknown',
    accountStatus,
  );
  return {
    driverId: str(o['driverId'], status?.['driverId'], o['id']) ?? fallbackId,
    name: str(core['nameAr'], o['nameAr'], core['fullName'], core['name'], core['displayName'], o['fullName'], o['name'], core['nameEn'], o['nameEn']) ?? '—',
    nameEn: str(core['nameEn'], o['nameEn']),
    isVerified:
      bool(core['isVerified'], core['verified'], core['identityVerified'], core['nafathVerified'], core['isNafathVerified'], o['identityVerified']) ??
      (verification ? /^verified$/i.test(verification) : null),
    statusKey,
    accountStatus,
    nextStep: str(status?.['nextStep']),
    // An inactive account never takes trips, even if an older answer still says it can.
    canTakeTrips: statusKey === 'account_inactive' ? false : bool(status?.['canTakeTrips']),
    statusChangedAtUtc: str(status?.['statusChangedAtUtc']),
    steps: arr(reg['steps']).map(toStep).filter((s): s is RideDriverStep => !!s),
    documents: arr(reg['documents']).map(toDocument).filter((d): d is RideDriverDocument => !!d),
    vehicle: toVehicle(reg['vehicle'] ?? o['vehicle']),
    carsCount: Array.isArray(o['cars']) ? o['cars'].length : null,
    cars: arr(o['cars']).map(toCar).filter((c): c is RideDriverCar => !!c),
    ...vehicleChangeFields(toVehicleChange(o['vehicleChange'] ?? reg['vehicleChange'])),
    decisions: arr(o['decisions'] ?? reg['decisions']).map(toDecision).filter((d): d is RideDriverDecision => !!d),
    // TAS-3734: additive; an older relay without it shows no summary.
    mismatchReports: toDriverMismatchSummary(o['mismatchReports']),
  };
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const PROBLEMS: readonly RideStepProblem[] = ['missing', 'expired', 'rejected', 'not_verified'];

function toStep(raw: unknown): RideDriverStep | null {
  const o = obj(raw);
  const key = str(o?.['key']);
  if (!o || !key) return null;
  const problem = str(o['problem']);
  return { key, done: o['done'] === true, problem: problem && (PROBLEMS as readonly string[]).includes(problem) ? (problem as RideStepProblem) : null };
}

function toRenewal(raw: unknown): RideDriverRenewal | null {
  const o = obj(raw);
  const status = str(o?.['status']);
  if (!o || (status !== 'pending' && status !== 'rejected')) return null;
  return {
    status,
    expiresOn: str(o['expiresOn']),
    rejectionReason: str(o['rejectionReason']),
    number: str(o['number']),
    contentType: str(o['contentType']),
    sizeBytes: num(o['sizeBytes']),
    uploadedAtUtc: str(o['uploadedAtUtc']),
  };
}

function toDocument(raw: unknown): RideDriverDocument | null {
  const o = obj(raw);
  const type = str(o?.['type']);
  if (!o || !type) return null;
  return {
    type,
    number: str(o['number']),
    expiresOn: str(o['expiresOn']),
    isExpired: o['isExpired'] === true,
    contentType: str(o['contentType']),
    sizeBytes: num(o['sizeBytes']),
    uploadedAtUtc: str(o['uploadedAtUtc']),
    isRejected: o['isRejected'] === true,
    rejectionReason: str(o['rejectionReason']),
    rejectedAtUtc: str(o['rejectedAtUtc']),
    expiresInDays: num(o['expiresInDays']),
    expiresSoon: o['expiresSoon'] === true,
    renewal: toRenewal(o['renewal']),
  };
}

function toVehicle(raw: unknown): RideDriverVehicle | null {
  const o = obj(raw);
  if (!o) return null;
  const category = obj(o['category']);
  return {
    plateNumber: str(o['plateNumber']),
    make: str(o['make']),
    model: str(o['model']),
    color: str(o['color']),
    year: num(o['year']),
    categoryKey: str(o['categoryKey'], category?.['key']),
    categoryNameAr: str(o['categoryNameAr'], category?.['nameAr']),
    categoryNameEn: str(o['categoryNameEn'], category?.['nameEn']),
  };
}

/**
 * TAS-3565 (C-020): one row of the detail's `cars`. A row without an id is dropped (nothing can be
 * opened or changed on it); the car fields may come nested (`vehicle`) or flat.
 */
export function toCar(raw: unknown): RideDriverCar | null {
  const o = obj(raw);
  const id = str(o?.['id'], o?.['vehicleId']);
  if (!o || !id) return null;
  const vehicle = toVehicle(o['vehicle']) ?? toVehicle(o)!;
  return {
    id,
    vehicle,
    isActive: o['isActive'] === true,
    canChoose: o['canChoose'] === true,
    cannotChooseReason: str(o['cannotChooseReason']),
    canRemove: o['canRemove'] === true,
    seats: num(o['seats']),
    insurance: toInsurance(o['insurance']),
    photoCount: num(o['photoCount']),
    documents: arr(o['documents']).map(toDocument).filter((d): d is RideDriverDocument => !!d),
  };
}

function toInsurance(raw: unknown): RideCarInsurance | null {
  const o = obj(raw);
  const status = str(o?.['status']);
  if (!o || !status) return null;
  return { status, expiresOn: str(o['expiresOn']), expiresInDays: num(o['expiresInDays']) };
}

/**
 * TAS-3560: the detail's `vehicleChange` (the driver app's `change` shape). A missing status
 * counts as pending_review: the admin detail carries the request the reviewer must decide.
 */
export function toVehicleChange(raw: unknown): RideVehicleChange | null {
  const o = obj(raw);
  if (!o) return null;
  return {
    id: str(o['id']),
    kind: str(o['kind']) ?? 'edit',
    vehicleId: str(o['vehicleId']),
    status: str(o['status']) ?? 'pending_review',
    plateNumber: str(o['plateNumber']),
    make: str(o['make']),
    model: str(o['model']),
    color: str(o['color']),
    year: num(o['year']),
    files: arr(o['files'])
      .map((f): RideVehicleChangeFile | null => {
        const x = obj(f);
        const type = str(x?.['type']);
        if (!x || !type) return null;
        return {
          type,
          contentType: str(x['contentType']),
          sizeBytes: num(x['sizeBytes']),
          expiresOn: str(x['expiresOn']),
          uploadedAtUtc: str(x['uploadedAtUtc']),
        };
      })
      .filter((f): f is RideVehicleChangeFile => !!f),
    rejectionReason: str(o['rejectionReason']),
    createdAtUtc: str(o['createdAtUtc']),
    submittedAtUtc: str(o['submittedAtUtc']),
    decidedAtUtc: str(o['decidedAtUtc']),
  };
}

/** The detail's two car-change fields: the request itself and whether it waits for a decision. */
export function vehicleChangeFields(change: RideVehicleChange | null): Pick<RideDriverDetail, 'vehicleChange' | 'vehicleChangePending'> {
  return { vehicleChange: change, vehicleChangePending: change?.status === 'pending_review' };
}

/**
 * TAS-3536: GET api/admin/ride/drivers/vehicle-categories, a bare array or wrapped. Rows without
 * a key are dropped; a missing isActive counts as active (the server only lists usable ones).
 */
export function toVehicleCategories(raw: unknown): RideVehicleCategory[] {
  const payload = unwrap(raw);
  const o = obj(payload);
  const list = Array.isArray(payload) ? payload : arr(o?.['items'] ?? o?.['categories']);
  return list
    .map((row): RideVehicleCategory | null => {
      const c = obj(row);
      const key = str(c?.['key'], c?.['categoryKey']);
      if (!c || !key) return null;
      return {
        key,
        nameAr: str(c['nameAr']) ?? key,
        nameEn: str(c['nameEn']) ?? key,
        seats: num(c['seats']) ?? 0,
        sortOrder: num(c['sortOrder']) ?? 0,
        isActive: bool(c['isActive']) ?? true,
        updatedAtUtc: str(c['updatedAtUtc']) ?? '',
      };
    })
    .filter((c): c is RideVehicleCategory => !!c);
}

function toDecision(raw: unknown): RideDriverDecision | null {
  const o = obj(raw);
  const action = str(o?.['action']);
  if (!o || !action) return null;
  return {
    action,
    documentType: str(o['documentType']),
    categoryKey: str(o['categoryKey']),
    reason: str(o['reason']),
    reviewedBy: str(o['reviewedBy'], o['reviewerName']),
    statusBefore: str(o['statusBefore']),
    statusAfter: str(o['statusAfter']),
    decidedAtUtc: str(o['decidedAtUtc']),
  };
}
