import {
  RideRatingDispute, RideRatingDisputeCounts, RideRatingDisputeDetail, RideRatingDisputePage, RideRatingDisputeStatus,
} from '../interfaces/ride-rating-disputes.model';
import { toTripDetail } from './ride-trips-normalize';

/**
 * TAS-3679: reads the rating-disputes relay's answers into the page's shapes. Every field is read
 * defensively (missing → null / '' / false), so an older or newer relay never breaks the page. An
 * answer wrapped in { data } is accepted too.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
const key = (v: unknown): string | null => str(v)?.toLowerCase() ?? null;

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

const STATUSES: readonly RideRatingDisputeStatus[] = ['open', 'accepted', 'refused'];

export function toDisputeStatus(v: unknown): RideRatingDisputeStatus {
  const k = (key(v) ?? '') as RideRatingDisputeStatus;
  return STATUSES.includes(k) ? k : 'open';
}

/** Real stars 1–5; null when the trip wasn't rated (0 or missing). */
export function toRatingStars(v: unknown): number | null {
  const n = num(v);
  return n === null || n <= 0 ? null : Math.min(5, Math.round(n));
}

export function toRatingDispute(raw: unknown): RideRatingDispute | null {
  const d = obj(raw);
  const disputeId = str(d?.['disputeId']) ?? str(d?.['id']);
  if (!d || !disputeId) return null;
  return {
    disputeId,
    tripId: str(d['tripId']) ?? '',
    driverUserId: str(d['driverUserId']),
    driverName: pick(d, 'driverName', 'captainName', 'driver', 'captain') ?? '',
    reasonKey: key(d['reasonKey'] ?? d['reason']),
    reasonText: str(d['reasonText']),
    note: str(d['note']),
    statusKey: toDisputeStatus(d['statusKey'] ?? d['status']),
    statusText: str(d['statusText']),
    openedAtUtc: str(d['openedAtUtc']) ?? str(d['createdAtUtc']),
    decidedAtUtc: str(d['decidedAtUtc']),
    decidedBy: pick(d, 'decidedByName', 'decidedBy'),
    ratingStars: toRatingStars(d['ratingStars']),
    ratingExclusionKey: key(d['ratingExclusionKey']),
    refusableFromUtc: str(d['refusableFromUtc']),
    awaitingRating: d['awaitingRating'] === true,
  };
}

export function toDisputeCounts(raw: unknown): RideRatingDisputeCounts {
  const c = obj(raw);
  return { open: count(c?.['open']), oldestOpenAtUtc: str(c?.['oldestOpenAtUtc']) };
}

export function toDisputePage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideRatingDisputePage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toRatingDispute).filter((x): x is RideRatingDispute => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    counts: toDisputeCounts(r['counts']),
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalCount,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
  };
}

/**
 * One dispute's details. The dispute's fields come flat beside decisionNote / canDecide /
 * canAccept / trip (the guide), or under `dispute` / `item`.
 */
export function toDisputeDetail(raw: unknown, disputeId: string): RideRatingDisputeDetail {
  const r = unwrap(raw, 'canDecide') ?? {};
  const inner = obj(r['dispute']) ?? obj(r['item']) ?? r;
  const dispute = toRatingDispute(inner) ?? toRatingDispute({ ...inner, disputeId }) ?? (toRatingDispute({ disputeId }) as RideRatingDispute);
  const tripRaw = obj(r['trip']);
  const trip = tripRaw ? toTripDetail(tripRaw, dispute.tripId) : null;
  // The list's stars and reason may be missing here; the trip's rating carries them too.
  const rating = trip?.rating && !trip.rating.skippedAtUtc ? trip.rating : null;
  if (dispute.ratingStars === null && rating) dispute.ratingStars = toRatingStars(rating.stars);
  if (!dispute.ratingExclusionKey && rating?.exclusionKey) dispute.ratingExclusionKey = rating.exclusionKey;
  if (!dispute.refusableFromUtc) dispute.refusableFromUtc = str(r['refusableFromUtc']);
  if (!dispute.awaitingRating && r['awaitingRating'] === true) dispute.awaitingRating = true;
  const canDecide = r['canDecide'] === true;
  // TAS-3904: before Ride's deploy there is no canRefuse: refusing follows canDecide, as before.
  const canRefuse = typeof r['canRefuse'] === 'boolean' ? r['canRefuse'] : canDecide;
  return {
    dispute,
    decisionNote: str(r['decisionNote']) ?? str(inner?.['decisionNote']),
    canDecide,
    canAccept: canDecide && r['canAccept'] === true,
    canRefuse: canDecide && canRefuse,
    trip,
  };
}
