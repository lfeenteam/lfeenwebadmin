/**
 * TAS-3709: «صندوق لفين رايد المالي» — the captains' ledgers, the riders' debts and the debt limits,
 * plus the cancellation & waiting fee rules (TAS-3685). Every field is the relay's own
 * (api/admin/ride/…), which passes Ride's answer through unchanged. Amounts are in halalas.
 *
 * Ledger sign: positive = Lfeen owes the captain, negative = the captain owes Lfeen. Entries are
 * never edited or deleted; a mistake is corrected with an adjustment that carries a note.
 */

export const RIDE_MONEY_RULES = {
  pageSize: 20,
  /** Debt limits: 1 … 10,000,000 halalas; the second ≥ the first; 1 … 90 days. */
  limitMinHalalas: 1,
  limitMaxHalalas: 10_000_000,
  ageMinDays: 1,
  ageMaxDays: 90,
  /** Trip fee rules: fees 0 … 100,000 halalas, minutes 0 … 60, share 0 … 100. */
  feeMaxHalalas: 100_000,
  minutesMax: 60,
  /** requestId sent with a captain's payment / adjustment (≤ 100 characters). */
  requestIdMax: 100,
  noteMax: 500,
  referenceMax: 100,
} as const;

// ── Captains ────────────────────────────────────────────────────────────────

export type RideDriverDebtStatus = 'ok' | 'warning' | 'cash_blocked' | 'online_blocked';
export const RIDE_DRIVER_DEBT_STATUSES: RideDriverDebtStatus[] = ['ok', 'warning', 'cash_blocked', 'online_blocked'];

/** ?filter= of GET driver-ledger/drivers; '' = every captain with a ledger entry. */
export type RideLedgerFilter = '' | 'debt' | 'blocked' | 'flagged';
export const RIDE_LEDGER_FILTERS: RideLedgerFilter[] = ['', 'debt', 'blocked', 'flagged'];

export interface RideLedgerDriver {
  driverId: string;
  /** The guide's `driverName` (older answers sent `name`). */
  name: string;
  /** TAS-3710: the captain's city (`cityCode`), null when the answer has none. */
  cityCode: string | null;
  balanceHalalas: number;
  /** TAS-3710: what the captain owes Lfeen (≥ 0); from −balance when the answer has no `owesHalalas`. */
  owesHalalas: number;
  /** TAS-3710: the oldest unpaid entry, the age the second limit counts from. */
  oldestUnpaidAtUtc: string | null;
  statusKey: string;
  isFlagged: boolean;
  unpaidReportsLast30Days: number;
  /**
   * TAS-3739: riders' declarations in the last 30 days that they paid more than the captain said
   * (dispute_opened + rider_paid_more). Context only: the "under review" rule stays the reports.
   * 0 when the relay doesn't send it.
   */
  mismatchedDeclarationsLast30Days: number;
}

export interface RideMoneyPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  hasMore: boolean;
}

/** The `debt` part of one captain's ledger. */
export interface RideDriverDebt {
  balanceHalalas: number;
  owesHalalas: number;
  statusKey: string;
  statusText: string | null;
  firstLimitHalalas: number;
  secondLimitHalalas: number;
  warningFromHalalas: number;
  maxDebtAgeDays: number;
  oldestUnpaidAtUtc: string | null;
  onlineBlockedFromUtc: string | null;
  cashTripsAllowed: boolean;
  mayBeOnline: boolean;
  unpaidReportsLast30Days: number;
  isFlagged: boolean;
}

export type RideLedgerKind =
  | 'cash_trip_commission' | 'waiting_fee_share' | 'rider_debt_paid' | 'driver_payment' | 'adjustment' | 'card_trip_net';

export interface RideLedgerEntry {
  entryId: string;
  kindKey: string;
  text: string | null;
  amountHalalas: number;
  tripId: string | null;
  occurredAtUtc: string | null;
  reference: string | null;
  note: string | null;
  /** The relay's `createdBy` (older answers: `recordedBy`). null = the system (the relay's "system" is read as null — BUG-5193); 'lfeen-payments' = a payment link. */
  recordedBy: string | null;
}

export interface RideDriverLedger {
  /** BUG-5056: the captain's name and city as the ledger's answer sends them (null when absent). */
  driverName: string | null;
  cityCode: string | null;
  debt: RideDriverDebt;
  entries: RideMoneyPage<RideLedgerEntry>;
  /** Only on a write's answer: the same request was already recorded (nothing new was added). */
  alreadyRecorded: boolean;
}

export interface RideLedgerPaymentBody {
  amountHalalas: number;
  reference: string | null;
  note: string | null;
  requestId: string;
}

export interface RideLedgerAdjustmentBody {
  amountHalalas: number;
  note: string;
  requestId: string;
}

// ── Riders' debts ───────────────────────────────────────────────────────────

export type RideRiderDebtStatus = 'open' | 'disputed' | 'paid' | 'waived';
export type RideRiderDebtFilter = 'outstanding' | RideRiderDebtStatus | 'all';
/** The tabs' order: «الكل» first. */
export const RIDE_RIDER_DEBT_FILTERS: RideRiderDebtFilter[] = ['all', 'outstanding', 'open', 'disputed', 'paid', 'waived'];
export const RIDE_RIDER_DEBT_DEFAULT_FILTER: RideRiderDebtFilter = 'outstanding';

export type RideRiderDebtCounts = Record<RideRiderDebtFilter, number>;

export interface RideRiderDebtPayment {
  amountHalalas: number;
  method: string | null;
  reference: string | null;
  recordedBy: string | null;
  atUtc: string | null;
}

export interface RideRiderDebtDecision {
  /** uphold / waive / reduce; null when the relay sends only who decided, when and the note. */
  decision: string | null;
  note: string | null;
  decidedBy: string | null;
  atUtc: string | null;
}

export interface RideRiderDebt {
  debtId: string;
  /** BUG-5056: from the row's wrapper ({ debt, riderName }); null when absent. */
  riderName: string | null;
  tripId: string | null;
  statusKey: string;
  statusText: string | null;
  reasonKey: string;
  reasonText: string | null;
  amountHalalas: number;
  paidHalalas: number;
  remainingHalalas: number;
  tripFareHalalas: number | null;
  cashCollectedHalalas: number | null;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  tripEndedAtUtc: string | null;
  disputeReasonKey: string | null;
  createdAtUtc: string | null;
  settledAtUtc: string | null;
  /** Details only (GET rider-debts/{id}); their names aren't documented, so they are read leniently. */
  disputeNote: string | null;
  decision: RideRiderDebtDecision | null;
  payments: RideRiderDebtPayment[];
}

export interface RideRiderDebtList extends RideMoneyPage<RideRiderDebt> {
  counts: RideRiderDebtCounts;
}

export type RideDebtDecision = 'uphold' | 'waive' | 'reduce';

export interface RideRiderDebtPaymentBody {
  amountHalalas: number;
  reference: string | null;
}

export interface RideRiderDebtDecideBody {
  decision: RideDebtDecision;
  /** Only with reduce: the full right amount (not the difference). */
  amountHalalas?: number;
  note: string;
}

// ── Debt limits ─────────────────────────────────────────────────────────────

export interface RideDebtLimitValues {
  firstLimitHalalas: number;
  secondLimitHalalas: number;
  maxDebtAgeDays: number;
}

export interface RideDebtLimits {
  platform: RideDebtLimitValues & { isDefault: boolean; warningPercent: number };
  zones: (RideDebtLimitValues & { zoneCode: string })[];
}

// ── Trip fee rules (TAS-3685) ───────────────────────────────────────────────

export interface RideTripFeeRule {
  ruleId: string;
  zoneCode: string | null;
  categoryKey: string | null;
  cancelFeeHalalas: number;
  cancelFreeMinutes: number;
  waitPerMinuteHalalas: number;
  waitFreeMinutes: number;
  waitMaxMinutes: number;
  driverSharePercent: number;
  effectiveFromUtc: string | null;
  isCurrent: boolean;
  createdBy: string | null;
}

export interface RideTripFeeRuleBody {
  zoneCode: string | null;
  categoryKey: string | null;
  cancelFeeHalalas: number;
  cancelFreeMinutes: number;
  waitPerMinuteHalalas: number;
  waitFreeMinutes: number;
  waitMaxMinutes: number;
  driverSharePercent: number;
  effectiveFromUtc: string | null;
}
