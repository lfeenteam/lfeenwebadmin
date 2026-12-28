/**
 * TAS-3739: riders' payment declarations that differ from what the captain said (TAS-3738), read-only
 * for the admin. GET api/admin/ride/payment-declarations (RideSupport.View), newest first. The rider
 * never shows: the answer has no rider data at all.
 *
 * TAS-4031 asks the API for a few more fields (`counts`, the `outcome` filter, `debtId`,
 * `paymentMethod`). Each is optional here: the page shows what they add when they come, and works
 * the same without them.
 */

/** The three outcomes the list holds (a declaration that matches is never listed). */
export type RideDeclarationOutcome = 'dispute_opened' | 'rider_paid_more' | 'rider_paid_less';
export const RIDE_DECLARATION_OUTCOMES: readonly RideDeclarationOutcome[] = ['dispute_opened', 'rider_paid_more', 'rider_paid_less'];

export type RideDeclarationPaymentMethod = 'cash' | 'transfer';

export const RIDE_DECLARATION_RULES = {
  pageSize: 20,
  /** The longest period the API accepts (from → to, inclusive). */
  maxRangeDays: 366,
  /** The quick periods above the list, in days ending today; 30 is the captains list's window. */
  quickRanges: [1, 7, 30, 90] as readonly number[],
  defaultRangeDays: 30,
} as const;

export interface RidePaymentDeclaration {
  tripId: string;
  driverId: string | null;
  driverName: string | null;
  /** One of the three, or another value as the API sent it (shown as it came); null when missing. */
  outcomeKey: string | null;
  riderPaidHalalas: number;
  captainCollectedHalalas: number;
  transferReference: string | null;
  declaredAtUtc: string | null;
  /** TAS-4031: the debt the declaration turned into a dispute (dispute_opened only); null otherwise or before the API sends it. */
  debtId: string | null;
  /** TAS-4031: null before the API sends it. */
  paymentMethod: RideDeclarationPaymentMethod | null;
}

/** TAS-4031: per outcome, for the same period and captain; null before the API sends it. */
export interface RideDeclarationCounts {
  disputeOpened: number;
  riderPaidMore: number;
  riderPaidLess: number;
}

export interface RideDeclarationPage {
  items: RidePaymentDeclaration[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
  counts: RideDeclarationCounts | null;
}

export interface RideDeclarationQuery {
  /** yyyy-MM-dd, Riyadh day; null = no bound. */
  from: string | null;
  to: string | null;
  driverId: string | null;
  /** TAS-4031; null = every outcome. */
  outcome: RideDeclarationOutcome | null;
  pageNumber: number;
  pageSize: number;
}
