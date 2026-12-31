import {
  RIDE_TRIP_REFUND_REJECTIONS, RideTripRefund, RideTripRefundCounts, RideTripRefundDetail, RideTripRefundMethod, RideTripRefundPage,
  RideTripRefundRejection, RideTripRefundStatus,
} from '../interfaces/ride-trip-refunds.model';
import { toTripDetail } from './ride-trips-normalize';

/**
 * TAS-4090: reads the trip-refunds relay's answers into the page's shapes. Every field is read
 * defensively (missing → null / 0 / false), so an older or newer relay never breaks the page. An
 * answer wrapped in { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
const key = (v: unknown): string | null => str(v)?.toLowerCase() ?? null;
/** Whole halalas, never negative; null when not sent. */
const halalas = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.max(0, Math.round(n));
};

/** The first non-empty text among the keys (a plain value, or an object's name). */
function pick(r: Raw, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = r?.[k];
    const s = str(v) ?? str(obj(v)?.['name']) ?? str(obj(v)?.['fullName']);
    if (s) return s;
  }
  return null;
}

/** The payload itself, or its `data` when the relay wraps it. */
function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

const STATUSES: readonly RideTripRefundStatus[] = [
  'requested', 'in_review', 'awaiting_approval', 'approved', 'failed', 'refunded', 'rejected', 'withdrawn',
];

export function toRefundStatus(v: unknown): RideTripRefundStatus {
  const k = (key(v) ?? '') as RideTripRefundStatus;
  return STATUSES.includes(k) ? k : 'requested';
}

export function toRefundMethod(v: unknown): RideTripRefundMethod | null {
  const k = key(v);
  return k === 'card' || k === 'points' ? k : null;
}

export function toTripRefund(raw: unknown): RideTripRefund | null {
  const d = obj(raw);
  const refundId = str(d?.['refundId']) ?? str(d?.['id']);
  if (!d || !refundId) return null;
  return {
    refundId,
    number: str(d['number']) ?? '',
    tripId: str(d['tripId']) ?? '',
    riderUserId: str(d['riderUserId']),
    riderName: pick(d, 'riderName', 'rider') ?? '',
    driverUserId: str(d['driverUserId']),
    driverName: pick(d, 'driverName', 'captainName', 'driver', 'captain') ?? '',
    statusKey: toRefundStatus(d['statusKey'] ?? d['status']),
    reasonKey: key(d['reasonKey'] ?? d['reason']),
    reasonText: str(d['reasonText']),
    note: str(d['note']),
    requestedHalalas: halalas(d['requestedHalalas']) ?? 0,
    approvedHalalas: halalas(d['approvedHalalas']),
    captainHalalas: halalas(d['captainHalalas']),
    methodKey: toRefundMethod(d['methodKey'] ?? d['method']),
    points: halalas(d['points']),
    failureCode: key(d['failureCode']),
    requestedAtUtc: str(d['requestedAtUtc']) ?? str(d['createdAtUtc']),
    takenBy: pick(d, 'takenBy', 'takenByName'),
    takenAtUtc: str(d['takenAtUtc']),
    decidedBy: pick(d, 'decidedBy', 'decidedByName'),
    decidedAtUtc: str(d['decidedAtUtc']),
    confirmedBy: pick(d, 'confirmedBy', 'confirmedByName'),
    rejectionKey: key(d['rejectionKey']),
    completedAtUtc: str(d['completedAtUtc']),
    captainDeductionHalalas: halalas(d['captainDeductionHalalas']),
  };
}

export function toRefundCounts(raw: unknown): RideTripRefundCounts {
  const c = obj(raw);
  return {
    requested: count(c?.['requested']),
    inReview: count(c?.['inReview']),
    awaitingApproval: count(c?.['awaitingApproval']),
    failed: count(c?.['failed']),
    oldestRequestedAtUtc: str(c?.['oldestRequestedAtUtc']),
  };
}

export function toRefundPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideTripRefundPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toTripRefund).filter((x): x is RideTripRefund => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    counts: toRefundCounts(r['counts']),
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalCount,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
  };
}

/** The relay's ready reasons; the guide's four when it sends none. */
function toRejections(v: unknown): RideTripRefundRejection[] {
  const list = arr(v)
    .map((x) => {
      const o = obj(x);
      const k = key(o?.['key']) ?? key(x);
      return k ? { key: k, label: str(o?.['label']) } : null;
    })
    .filter((x): x is RideTripRefundRejection => !!x);
  return list.length ? list : RIDE_TRIP_REFUND_REJECTIONS.map((k) => ({ key: k, label: null }));
}

/**
 * One refund's details (also the answer of every decision). The refund's fields come under
 * `refund` (the guide), or flat beside the flags.
 */
export function toRefundDetail(raw: unknown, refundId: string): RideTripRefundDetail {
  const r = unwrap(raw, 'refund') ?? {};
  const inner = obj(r['refund']) ?? obj(r['item']) ?? r;
  const refund = toTripRefund(inner) ?? toTripRefund({ ...inner, refundId }) ?? (toTripRefund({ refundId }) as RideTripRefund);
  const tripRaw = obj(r['trip']);
  const paid = halalas(r['paidHalalas']) ?? 0;
  const refundable = halalas(r['refundableHalalas']) ?? Math.min(refund.requestedHalalas, paid || refund.requestedHalalas);
  return {
    refund,
    decisionNote: str(r['decisionNote']) ?? str(inner?.['decisionNote']),
    paidHalalas: paid,
    refundableHalalas: refundable,
    wouldReturnBy: toRefundMethod(r['wouldReturnBy']),
    supportLimitHalalas: halalas(r['supportLimitHalalas']) ?? 0,
    captainMaxHalalas: halalas(r['captainMaxHalalas']) ?? refundable,
    canTake: r['canTake'] === true,
    canDecide: r['canDecide'] === true,
    canConfirm: r['canConfirm'] === true,
    canReject: r['canReject'] === true,
    canSendAsPoints: r['canSendAsPoints'] === true,
    rejections: toRejections(r['rejections']),
    trip: tripRaw ? toTripDetail(tripRaw, refund.tripId) : null,
  };
}

/**
 * Approved but not sent: the guide marks it with `failureCode` on an approved refund; the relay may
 * also send statusKey = failed. Both read the same.
 */
export function refundNotSent(r: Pick<RideTripRefund, 'statusKey' | 'failureCode'>): boolean {
  return r.statusKey === 'failed' || (r.statusKey === 'approved' && !!r.failureCode);
}

/** Riyals → whole halalas from a typed amount ("12.5" → 1250); null when empty or not a number. */
export function riyalsToHalalas(text: string | number | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const latin = String(text).trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/٫/g, '.');
  // "1,250.50" groups thousands; a lone comma ("12,5") is the decimal mark.
  const s = latin.includes('.') ? latin.replace(/,/g, '') : latin.replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
