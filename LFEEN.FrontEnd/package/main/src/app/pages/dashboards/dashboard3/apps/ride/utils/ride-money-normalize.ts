import {
  RideDebtLimits, RideDriverDebt, RideDriverLedger, RideLedgerDriver, RideLedgerEntry, RideMoneyPage,
  RideRiderDebt, RideRiderDebtCounts, RideRiderDebtDecision, RideRiderDebtList, RideRiderDebtPayment, RideTripFeeRule,
} from '../interfaces/ride-money.model';

/**
 * TAS-3709: reads the relay's answers defensively (a missing or odd field never breaks a page),
 * and the riyal ⇄ halala conversions the forms use.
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
const bool = (v: unknown): boolean => v === true;
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** BUG-5193: the relay's "system" actor is read as null (= the system); a person's name is kept as is. */
const notSystem = (v: string | null): string | null => (v !== null && v.toLowerCase() === 'system' ? null : v);

function page<T>(raw: unknown, item: (r: unknown) => T | null): RideMoneyPage<T> {
  const r = obj(raw) ?? {};
  const items = (Array.isArray(raw) ? raw : list(r['items'])).map(item).filter((x): x is T => x !== null);
  const pageNo = Math.max(1, int(r['page'], 1));
  const pageSize = Math.max(1, int(r['pageSize'], items.length || 20));
  const totalCount = Math.max(items.length, int(r['totalCount'], items.length));
  return { items, page: pageNo, pageSize, totalCount, hasMore: r['hasMore'] === true };
}

// ── Captains ────────────────────────────────────────────────────────────────

export function toLedgerDriver(raw: unknown): RideLedgerDriver | null {
  const r = obj(raw);
  const driverId = str(r?.['driverId']);
  if (!r || !driverId) return null;
  const balanceHalalas = int(r['balanceHalalas']);
  return {
    driverId,
    // TAS-3710: the guide names it driverName; `name` is still read so an older answer keeps working.
    name: str(r['driverName']) ?? str(r['name']) ?? '',
    cityCode: str(r['cityCode']) ?? str(r['zoneCode']),
    balanceHalalas,
    owesHalalas: Math.max(0, num(r['owesHalalas']) !== null ? int(r['owesHalalas']) : -balanceHalalas),
    oldestUnpaidAtUtc: str(r['oldestUnpaidAtUtc']),
    statusKey: str(r['statusKey']) ?? 'ok',
    isFlagged: bool(r['isFlagged']),
    unpaidReportsLast30Days: Math.max(0, int(r['unpaidReportsLast30Days'])),
    mismatchedDeclarationsLast30Days: Math.max(0, int(r['mismatchedDeclarationsLast30Days'])),
  };
}

export function toLedgerDrivers(raw: unknown): RideMoneyPage<RideLedgerDriver> {
  return page(raw, toLedgerDriver);
}

export function toDriverDebt(raw: unknown): RideDriverDebt {
  const r = obj(raw) ?? {};
  const balanceHalalas = int(r['balanceHalalas']);
  return {
    balanceHalalas,
    owesHalalas: Math.max(0, num(r['owesHalalas']) !== null ? int(r['owesHalalas']) : -balanceHalalas),
    statusKey: str(r['statusKey']) ?? 'ok',
    statusText: str(r['statusText']),
    firstLimitHalalas: Math.max(0, int(r['firstLimitHalalas'])),
    secondLimitHalalas: Math.max(0, int(r['secondLimitHalalas'])),
    warningFromHalalas: Math.max(0, int(r['warningFromHalalas'])),
    maxDebtAgeDays: Math.max(0, int(r['maxDebtAgeDays'])),
    oldestUnpaidAtUtc: str(r['oldestUnpaidAtUtc']),
    onlineBlockedFromUtc: str(r['onlineBlockedFromUtc']),
    cashTripsAllowed: r['cashTripsAllowed'] !== false,
    mayBeOnline: r['mayBeOnline'] !== false,
    unpaidReportsLast30Days: Math.max(0, int(r['unpaidReportsLast30Days'])),
    isFlagged: bool(r['isFlagged']),
  };
}

export function toLedgerEntry(raw: unknown): RideLedgerEntry | null {
  const r = obj(raw);
  if (!r) return null;
  const amountHalalas = num(r['amountHalalas']);
  if (amountHalalas === null) return null;
  return {
    entryId: str(r['entryId']) ?? str(r['id']) ?? `${str(r['occurredAtUtc']) ?? ''}:${amountHalalas}`,
    kindKey: str(r['kindKey']) ?? '',
    text: str(r['text']),
    amountHalalas: Math.round(amountHalalas),
    tripId: str(r['tripId']),
    occurredAtUtc: str(r['occurredAtUtc']),
    reference: str(r['reference']),
    note: str(r['note']),
    // BUG-5056: the relay names it createdBy; recordedBy is still read for an older answer.
    // BUG-5193: the relay writes the system as "system"; it becomes null, which the page shows as «النظام / System».
    recordedBy: notSystem(str(r['createdBy']) ?? str(r['recordedBy'])),
  };
}

export function toDriverLedger(raw: unknown): RideDriverLedger {
  const r = obj(raw) ?? {};
  const debt = toDriverDebt(r['debt']);
  // BUG-5056: the reports count and the flag sit beside `debt` in the relay's answer (inside it in older ones).
  if (num(r['unpaidReportsLast30Days']) !== null) debt.unpaidReportsLast30Days = Math.max(0, int(r['unpaidReportsLast30Days']));
  if (typeof r['isFlagged'] === 'boolean') debt.isFlagged = r['isFlagged'];
  return {
    driverName: str(r['driverName']),
    cityCode: str(r['cityCode']),
    debt,
    entries: page(r['entries'], toLedgerEntry),
    alreadyRecorded: bool(r['alreadyRecorded']),
  };
}

// ── Riders' debts ───────────────────────────────────────────────────────────

function toDebtPayment(raw: unknown): RideRiderDebtPayment | null {
  const r = obj(raw);
  const amount = num(r?.['amountHalalas']);
  if (!r || amount === null) return null;
  return {
    amountHalalas: Math.round(amount),
    method: str(r['method']),
    reference: str(r['reference']),
    recordedBy: str(r['recordedBy']),
    atUtc: str(r['paidAtUtc']) ?? str(r['recordedAtUtc']) ?? str(r['createdAtUtc']) ?? str(r['atUtc']),
  };
}

function toDecision(r: Raw): RideRiderDebtDecision | null {
  const d = obj(r['decision']);
  if (d) {
    return {
      decision: str(d['decision']) ?? str(d['key']) ?? str(d['decisionKey']),
      note: str(d['note']),
      decidedBy: str(d['decidedBy']),
      atUtc: str(d['decidedAtUtc']) ?? str(d['atUtc']),
    };
  }
  const key = str(r['decision']) ?? str(r['decisionKey']);
  const note = str(r['decisionNote']);
  const decidedBy = str(r['decidedBy']);
  const atUtc = str(r['decidedAtUtc']);
  // BUG-5056: the relay sends decidedBy / decisionNote / decidedAtUtc, without a decision key.
  if (!key && !note && !decidedBy && !atUtc) return null;
  return { decision: key, note, decidedBy, atUtc };
}

/**
 * BUG-5056: the relay wraps each debt with its rider ({ debt: {…}, riderName, … }); an older answer
 * sent the debt's fields flat. The wrapper's own fields are read next to the debt's.
 */
export function toRiderDebt(raw: unknown): RideRiderDebt | null {
  const outer = obj(raw);
  const inner = obj(outer?.['debt']);
  const r = inner && str(inner['debtId']) ? { ...outer, ...inner } : outer;
  const debtId = str(r?.['debtId']);
  if (!r || !debtId) return null;
  const amountHalalas = Math.max(0, int(r['amountHalalas']));
  const remainingHalalas = Math.max(0, int(r['remainingHalalas'], amountHalalas));
  return {
    debtId,
    riderName: str(r['riderName']),
    tripId: str(r['tripId']),
    statusKey: str(r['statusKey']) ?? 'open',
    statusText: str(r['statusText']),
    reasonKey: str(r['reasonKey']) ?? '',
    reasonText: str(r['reasonText']),
    amountHalalas,
    paidHalalas: Math.max(0, int(r['paidHalalas'], amountHalalas - remainingHalalas)),
    remainingHalalas,
    tripFareHalalas: num(r['tripFareHalalas']) === null ? null : int(r['tripFareHalalas']),
    cashCollectedHalalas: num(r['cashCollectedHalalas']) === null ? null : int(r['cashCollectedHalalas']),
    pickupAddress: str(r['pickupAddress']),
    dropoffAddress: str(r['dropoffAddress']),
    tripEndedAtUtc: str(r['tripEndedAtUtc']),
    disputeReasonKey: str(r['disputeReasonKey']),
    createdAtUtc: str(r['createdAtUtc']),
    settledAtUtc: str(r['settledAtUtc']),
    disputeNote: str(r['disputeNote']) ?? str(obj(r['dispute'])?.['note']),
    decision: toDecision(r),
    payments: list(r['payments']).map(toDebtPayment).filter((p): p is RideRiderDebtPayment => p !== null),
  };
}

/**
 * BUG-5056: the relay answers { counts: { open, disputed, paid, waived }, debts: { items, totalCount, … } }.
 * «المستحقة» = open + disputed and «الكل» = the four together, unless the answer sends them itself.
 */
export function toRiderDebtList(raw: unknown): RideRiderDebtList {
  const r = obj(raw);
  const debts = r && (obj(r['debts']) || Array.isArray(r['debts'])) ? r['debts'] : raw;
  const p = page(debts, toRiderDebt);
  const c = obj(r?.['counts']) ?? {};
  const n = (k: string) => Math.max(0, int(c[k]));
  const has = (k: string) => num(c[k]) !== null;
  const open = n('open');
  const disputed = n('disputed');
  const paid = n('paid');
  const waived = n('waived');
  const counts: RideRiderDebtCounts = {
    all: has('all') ? n('all') : open + disputed + paid + waived,
    outstanding: has('outstanding') ? n('outstanding') : open + disputed,
    open,
    disputed,
    paid,
    waived,
  };
  return { ...p, counts };
}

/** The part of a debt already paid (the lowest amount a "reduce" decision may set). */
export function debtPaidPart(d: Pick<RideRiderDebt, 'amountHalalas' | 'remainingHalalas'>): number {
  return Math.max(0, d.amountHalalas - d.remainingHalalas);
}

// ── Debt limits ─────────────────────────────────────────────────────────────

export function toDebtLimits(raw: unknown): RideDebtLimits {
  const r = obj(raw) ?? {};
  const p = obj(r['platform']) ?? {};
  return {
    platform: {
      firstLimitHalalas: int(p['firstLimitHalalas']),
      secondLimitHalalas: int(p['secondLimitHalalas']),
      maxDebtAgeDays: int(p['maxDebtAgeDays']),
      isDefault: p['isDefault'] === true,
      warningPercent: int(p['warningPercent'], 80),
    },
    zones: list(r['zones'])
      .map((z) => obj(z))
      .filter((z): z is Raw => !!z && !!str(z['zoneCode']))
      .map((z) => ({
        zoneCode: str(z['zoneCode'])!,
        firstLimitHalalas: int(z['firstLimitHalalas']),
        secondLimitHalalas: int(z['secondLimitHalalas']),
        maxDebtAgeDays: int(z['maxDebtAgeDays']),
      }))
      .sort((a, b) => a.zoneCode.localeCompare(b.zoneCode)),
  };
}

// ── Trip fee rules ──────────────────────────────────────────────────────────

export function toTripFeeRule(raw: unknown): RideTripFeeRule | null {
  const r = obj(raw);
  if (!r) return null;
  const share = num(r['driverSharePercent']);
  if (share === null) return null;
  const zoneCode = str(r['zoneCode']);
  const categoryKey = str(r['categoryKey']);
  const effectiveFromUtc = str(r['effectiveFromUtc']);
  return {
    ruleId: str(r['ruleId']) ?? str(r['id']) ?? `${zoneCode ?? ''}:${categoryKey ?? ''}:${effectiveFromUtc ?? ''}`,
    zoneCode,
    categoryKey,
    cancelFeeHalalas: int(r['cancelFeeHalalas']),
    cancelFreeMinutes: int(r['cancelFreeMinutes']),
    waitPerMinuteHalalas: int(r['waitPerMinuteHalalas']),
    waitFreeMinutes: int(r['waitFreeMinutes']),
    waitMaxMinutes: int(r['waitMaxMinutes'], 60),
    driverSharePercent: share,
    effectiveFromUtc,
    isCurrent: r['isCurrent'] === true,
    createdBy: str(r['createdBy']),
  };
}

export function toTripFeeRules(raw: unknown): RideTripFeeRule[] {
  const items = Array.isArray(raw) ? raw : list(obj(raw)?.['items']);
  return items.map(toTripFeeRule).filter((x): x is RideTripFeeRule => x !== null);
}

// ── Money in forms ──────────────────────────────────────────────────────────

/**
 * A riyal amount typed by the admin ("150", "150.5", "1,500.25", Arabic digits) in halalas, or null
 * when it isn't a number with at most two decimals.
 */
export function riyalsToHalalas(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const s = String(input)
    .trim()
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[,،\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const h = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return s.startsWith('-') ? -h : h;
}

/** Halalas as riyals with two decimals and thousands separators ("1,500.00"), unsigned. */
export function halalasToRiyals(h: number | null | undefined): string {
  if (h === null || h === undefined || !Number.isFinite(h)) return '—';
  return (Math.abs(h) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Halalas as an input's starting value ("75.00"), no separators. */
export function halalasToInput(h: number | null | undefined): string {
  return h === null || h === undefined || !Number.isFinite(h) ? '' : (h / 100).toFixed(2);
}

/** A whole number typed by the admin (Arabic digits too), or null. */
export function wholeNumber(input: string | number | null | undefined): number | null {
  const s = String(input ?? '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  return /^\d+$/.test(s) ? Number(s) : null;
}

/** A new request id (GUID) for a captain's payment / adjustment form. */
export function newRequestId(): string {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 3) | 8).toString(16);
  });
}
