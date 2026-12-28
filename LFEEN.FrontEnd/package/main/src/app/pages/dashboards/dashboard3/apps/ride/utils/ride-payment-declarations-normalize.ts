import {
  RideDeclarationCounts, RideDeclarationPage, RideDeclarationPaymentMethod, RidePaymentDeclaration,
} from '../interfaces/ride-payment-declarations.model';

/**
 * TAS-3739: reads the payment-declarations relay's answers. Every field is read defensively
 * (missing → null / 0), so an older or newer relay never breaks the page. An answer wrapped in
 * { data } is accepted too. The TAS-4031 fields (counts, debtId, paymentMethod) stay null until
 * the relay sends them.
 */

type Raw = Record<string, any> | null | undefined;

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const count = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));
const halalas = (v: unknown): number => Math.max(0, Math.round(num(v) ?? 0));

function unwrap(raw: unknown, ownKey: string): Raw {
  const r = obj(raw);
  if (!r) return null;
  const data = obj(r['data']);
  return data && !(ownKey in r) ? data : r;
}

function paymentMethod(v: unknown): RideDeclarationPaymentMethod | null {
  const k = str(v)?.toLowerCase();
  if (k === 'cash') return 'cash';
  if (k === 'transfer' || k === 'bank_transfer' || k === 'banktransfer') return 'transfer';
  return null;
}

export function toPaymentDeclaration(raw: unknown): RidePaymentDeclaration | null {
  const r = obj(raw);
  const tripId = str(r?.['tripId']);
  if (!r || !tripId) return null;
  return {
    tripId,
    driverId: str(r['driverId']),
    driverName: str(r['driverName']),
    outcomeKey: str(r['outcomeKey'])?.toLowerCase() ?? null,
    riderPaidHalalas: halalas(r['riderPaidHalalas']),
    captainCollectedHalalas: halalas(r['captainCollectedHalalas']),
    transferReference: str(r['transferReference']),
    declaredAtUtc: str(r['declaredAtUtc']),
    debtId: str(r['debtId']),
    paymentMethod: paymentMethod(r['paymentMethod']),
  };
}

/** TAS-4031's `counts`; null when the relay doesn't send it (or sends something else). */
export function toDeclarationCounts(raw: unknown): RideDeclarationCounts | null {
  const r = obj(raw);
  if (!r) return null;
  const keys = ['disputeOpened', 'riderPaidMore', 'riderPaidLess'];
  if (!keys.some((k) => num(r[k]) !== null)) return null;
  return {
    disputeOpened: count(r['disputeOpened']),
    riderPaidMore: count(r['riderPaidMore']),
    riderPaidLess: count(r['riderPaidLess']),
  };
}

export function toDeclarationPage(raw: unknown, q: { pageNumber: number; pageSize: number }): RideDeclarationPage {
  const r = unwrap(raw, 'items') ?? {};
  const items = arr(r['items']).map(toPaymentDeclaration).filter((x): x is RidePaymentDeclaration => !!x);
  const pageSize = Math.max(1, num(r['pageSize']) ?? q.pageSize);
  const totalCount = Math.max(0, num(r['totalCount']) ?? items.length);
  return {
    items,
    totalCount,
    pageNumber: Math.max(1, num(r['pageNumber']) ?? q.pageNumber),
    pageSize,
    totalPages: Math.max(1, num(r['totalPages']) ?? Math.ceil(totalCount / pageSize)),
    counts: toDeclarationCounts(r['counts']),
  };
}
