import {
  RIDE_PAYMENT_STATUSES, RidePayment, RidePaymentCounts, RidePaymentGateway, RidePaymentIssue, RidePaymentList,
  RidePaymentReconciliation,
} from '../interfaces/ride-payments.model';

/**
 * TAS-3725: reads the relay's payment answers defensively (a missing or odd field never breaks a page).
 * The API (AdminPaymentsDto / AdminPaymentDto / AdminPaymentsReconciliationDto) answers camelCase:
 *   list:    { counts: { pending, paid, … }, payments: { items, page, pageSize, totalCount, hasMore } }
 *   details: the list row + driverLedgerEntryId, riderDebtPaymentId, gateway
 *   check:   { healthy, checkedCount, truncated, issues: [{ paymentId, kind, text, ourStatusKey, … }] }
 * A body wrapped as { success, data } is unwrapped first.
 */

type Raw = Record<string, any>;
const obj = (v: unknown): Raw | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null;
const int = (v: unknown, fallback = 0): number => {
  const n = num(v);
  return n === null ? fallback : Math.round(n);
};
const intOrNull = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n);
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** { success, data: {…} } → {…}; anything else as it is. */
function unwrap(raw: unknown): unknown {
  const r = obj(raw);
  const data = r ? r['data'] : undefined;
  return r && 'success' in r && (obj(data) || Array.isArray(data)) ? data : raw;
}

function toGateway(raw: unknown): RidePaymentGateway | null {
  const r = obj(raw);
  const status = str(r?.['status']);
  if (!r || !status) return null;
  return {
    status: status.toLowerCase(),
    amountHalalas: int(r['amountHalalas']),
    amountReceivedHalalas: int(r['amountReceivedHalalas']),
    paidAtUtc: str(r['paidAtUtc']),
    failureCode: str(r['failureCode']),
  };
}

export function toRidePayment(raw: unknown): RidePayment | null {
  const r = obj(unwrap(raw));
  const paymentId = str(r?.['paymentId']) ?? str(r?.['id']);
  if (!r || !paymentId) return null;
  // amountHalalas is the API's own figure; `amount` (riyals) only when an answer lacks it.
  const halalas = intOrNull(r['amountHalalas']);
  const riyals = num(r['amount']);
  return {
    paymentId,
    purposeKey: (str(r['purposeKey']) ?? str(r['purpose']) ?? '').toLowerCase(),
    payerUserId: str(r['payerUserId']),
    payerName: str(r['payerName']),
    driverId: str(r['driverId']),
    driverName: str(r['driverName']),
    riderDebtId: str(r['riderDebtId']),
    statusKey: (str(r['statusKey']) ?? str(r['status']) ?? '').toLowerCase(),
    statusText: str(r['statusText']),
    amountHalalas: halalas ?? (riyals !== null ? Math.round(riyals * 100) : 0),
    currency: str(r['currency']) ?? 'SAR',
    intentId: str(r['intentId']),
    expiresAtUtc: str(r['expiresAtUtc']),
    paidAtUtc: str(r['paidAtUtc']),
    excessHalalas: Math.max(0, int(r['excessHalalas'])),
    failureCode: str(r['failureCode']),
    lastCheckedAtUtc: str(r['lastCheckedAtUtc']),
    createdAtUtc: str(r['createdAtUtc']),
    driverLedgerEntryId: str(r['driverLedgerEntryId']),
    riderDebtPaymentId: str(r['riderDebtPaymentId']),
    gateway: toGateway(r['gateway']),
  };
}

/** Every status present (0 when missing), and «الكل» = their sum unless the answer sends it. */
export function toPaymentCounts(raw: unknown): RidePaymentCounts {
  const c = obj(raw) ?? {};
  const counts = { all: 0 } as RidePaymentCounts;
  for (const k of RIDE_PAYMENT_STATUSES) counts[k] = Math.max(0, int(c[k]));
  const sum = RIDE_PAYMENT_STATUSES.reduce((s, k) => s + counts[k], 0);
  counts.all = num(c['all']) !== null ? Math.max(0, int(c['all'])) : sum;
  return counts;
}

export function toPaymentList(raw: unknown): RidePaymentList {
  const r = obj(unwrap(raw)) ?? {};
  const pageRaw = obj(r['payments']) ?? (Array.isArray(r['payments']) ? { items: r['payments'] } : r);
  const items = list(pageRaw['items']).map(toRidePayment).filter((x): x is RidePayment => x !== null);
  const page = Math.max(1, int(pageRaw['page'], 1));
  const pageSize = Math.max(1, int(pageRaw['pageSize'], items.length || 20));
  const totalCount = Math.max(items.length, int(pageRaw['totalCount'], items.length));
  return { items, page, pageSize, totalCount, hasMore: pageRaw['hasMore'] === true, counts: toPaymentCounts(r['counts']) };
}

function toIssue(raw: unknown): RidePaymentIssue | null {
  const r = obj(raw);
  const paymentId = str(r?.['paymentId']);
  const kind = str(r?.['kind']);
  if (!r || !paymentId || !kind) return null;
  return {
    paymentId,
    kind: kind.toLowerCase(),
    text: str(r['text']),
    ourStatusKey: (str(r['ourStatusKey']) ?? '').toLowerCase(),
    ourAmountHalalas: int(r['ourAmountHalalas']),
    gatewayStatus: str(r['gatewayStatus'])?.toLowerCase() ?? null,
    gatewayAmountHalalas: intOrNull(r['gatewayAmountHalalas']),
    excessHalalas: intOrNull(r['excessHalalas']),
  };
}

export function toReconciliation(raw: unknown): RidePaymentReconciliation {
  const r = obj(unwrap(raw)) ?? {};
  const issues = list(r['issues']).map(toIssue).filter((x): x is RidePaymentIssue => x !== null);
  return {
    // Healthy only when the API says so and nothing is listed.
    healthy: r['healthy'] === true && issues.length === 0,
    checkedCount: Math.max(0, int(r['checkedCount'])),
    truncated: r['truncated'] === true,
    issues,
  };
}

/**
 * Ride's status against Lfeen Payments' live answer: paid ⇔ succeeded with the same amount received.
 * null when there is no live answer to compare with.
 */
export function gatewayMatches(p: Pick<RidePayment, 'statusKey' | 'amountHalalas' | 'gateway'>): boolean | null {
  const g = p.gateway;
  if (!g) return null;
  const succeeded = g.status === 'succeeded';
  if (p.statusKey === 'paid') return succeeded && g.amountReceivedHalalas === p.amountHalalas;
  return !succeeded;
}
