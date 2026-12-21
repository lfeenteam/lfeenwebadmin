import {
  RideDriverDecision, RideDriverDetail, RideDriverDocument, RideDriverListItem, RideDriverPage,
  RideDriverRenewal, RideDriverStep, RideDriverVehicle, RideDriversServiceStatus, RideStepProblem,
} from '../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../interfaces/ride-zones.model';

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
  };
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
  return {
    driverId: id,
    name: str(o['fullName'], o['name'], o['displayName'], o['driverName'], core?.['fullName'], core?.['name'], core?.['displayName']) ?? '—',
    statusKey: str(o['statusKey'], status?.['statusKey'], typeof o['status'] === 'string' ? o['status'] : null) ?? 'unknown',
    plateNumber: str(o['plateNumber'], vehicle?.['plateNumber']),
    vehicleLabel: vehicleLabel({
      make: str(o['make'], o['vehicleMake'], vehicle?.['make']),
      model: str(o['model'], o['vehicleModel'], vehicle?.['model']),
      year: num(o['year'], o['vehicleYear'], vehicle?.['year']),
    }),
    atUtc: str(o['submittedAtUtc'], o['submittedAt'], o['updatedAtUtc'], o['lastUpdatedAtUtc'], o['createdAtUtc']),
    renewalPending:
      bool(o['hasPendingRenewal'], o['renewalPending'], o['hasRenewalPending']) ??
      docs.some((d) => obj(obj(d)?.['renewal'])?.['status'] === 'pending'),
  };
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
  return {
    driverId: str(o['driverId'], status?.['driverId'], o['id']) ?? fallbackId,
    name: str(core['fullName'], core['name'], core['displayName'], o['fullName'], o['name']) ?? '—',
    isVerified:
      bool(core['isVerified'], core['verified'], core['identityVerified'], core['nafathVerified'], core['isNafathVerified']) ??
      (verification ? /^verified$/i.test(verification) : null),
    statusKey: str(status?.['statusKey'], o['statusKey'], typeof o['status'] === 'string' ? o['status'] : null) ?? 'unknown',
    nextStep: str(status?.['nextStep']),
    steps: arr(reg['steps']).map(toStep).filter((s): s is RideDriverStep => !!s),
    documents: arr(reg['documents']).map(toDocument).filter((d): d is RideDriverDocument => !!d),
    vehicle: toVehicle(reg['vehicle'] ?? o['vehicle']),
    decisions: arr(o['decisions'] ?? reg['decisions']).map(toDecision).filter((d): d is RideDriverDecision => !!d),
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
  return { status, expiresOn: str(o['expiresOn']), rejectionReason: str(o['rejectionReason']) };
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
