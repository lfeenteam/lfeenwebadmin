import {
  RIDE_FINANCE_PERIODS, RIDE_FINANCE_RULES, RideFinanceByMethod, RideFinanceDashboard, RideFinanceDebtReason, RideFinanceExportFilter,
  RideFinanceExportKind, RideFinancePeriod, RideFinanceQuery,
} from '../interfaces/ride-finance.model';
import { daysInRange, isDay } from './ride-trips-normalize';

/**
 * TAS-3724: reading the finance relay (defensively, like the other Ride relays) and the few figures the
 * page works out from it. Every figure the page derives is a ratio or a difference of numbers the
 * relay sends; nothing is summed from rows in memory (the relay aggregates in SQL).
 */

type Raw = Record<string, any> | null | undefined;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
/** Whole halalas, never negative (every amount in this contract is a positive sum or count). */
const amount = (v: unknown): number => Math.max(0, Math.round(num(v)));

/** A number the relay sent, or null when the value isn't a number. */
const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * TAS-3889: a derived percent from the relay. undefined = not sent (a relay older than REL-0942, or an
 * unreadable value), so the page falls back to its own sum; null = the relay says there's nothing to
 * divide by ("—"); else the percent to one decimal.
 */
function relayPercent(o: Record<string, any>, key: string): number | null | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (v === null) return null;
  const n = finite(v);
  return n === null ? undefined : Math.round(n * 10) / 10;
}

/** TAS-3889: a signed halalas amount from the relay (ledger net); undefined when not sent or unreadable. */
function relaySigned(o: Record<string, any>, key: string): number | undefined {
  const n = finite(o[key]);
  return n === null ? undefined : Math.round(n);
}

/** Adds { key: value } only when the relay sent the value, so an older relay's answer keeps its shape. */
const sent = <T>(key: string, value: T | undefined): Record<string, T> => (value === undefined ? {} : { [key]: value });

export const RIDE_PAYMENT_METHOD_ORDER = ['cash', 'transfer', 'card'] as const;
export const RIDE_DEBT_REASON_ORDER = ['trip_balance', 'cancellation_fee', 'trip_fare'] as const;

const orderOf = (list: readonly string[], key: string) => {
  const i = list.indexOf(key);
  return i < 0 ? list.length : i;
};

export function isFinancePeriod(v: unknown): v is RideFinancePeriod {
  return RIDE_FINANCE_PERIODS.includes(v as RideFinancePeriod);
}

/** The relay's answer, with every missing number read as 0 so a partial answer still renders. */
export function toFinanceDashboard(raw: unknown): RideFinanceDashboard {
  const r = obj(raw) ?? {};
  const money = obj(r['money']) ?? {};
  const ledger = obj(r['ledger']) ?? {};
  const debts = obj(r['riderDebts']) ?? {};
  const ep = obj(r['electronicPayments']) ?? {};
  // TAS-4090: only when the relay sends it, so an older relay's answer keeps its shape.
  const refunds = obj(r['refunds']);

  const byPaymentMethod: RideFinanceByMethod[] = (Array.isArray(r['byPaymentMethod']) ? r['byPaymentMethod'] : [])
    .map((x: unknown) => obj(x))
    .filter((x: Raw): x is Record<string, any> => !!x && !!str(x['paymentMethodKey']))
    .map((x: Record<string, any>) => ({
      paymentMethodKey: str(x['paymentMethodKey'])!.toLowerCase(),
      completedTrips: amount(x['completedTrips']),
      fareHalalas: amount(x['fareHalalas']),
      commissionHalalas: amount(x['commissionHalalas']),
      driverNetHalalas: amount(x['driverNetHalalas']),
    }))
    .sort((a: RideFinanceByMethod, b: RideFinanceByMethod) =>
      orderOf(RIDE_PAYMENT_METHOD_ORDER, a.paymentMethodKey) - orderOf(RIDE_PAYMENT_METHOD_ORDER, b.paymentMethodKey));

  const byReason: RideFinanceDebtReason[] = (Array.isArray(debts['byReason']) ? debts['byReason'] : [])
    .map((x: unknown) => obj(x))
    .filter((x: Raw): x is Record<string, any> => !!x && !!str(x['reasonKey']))
    .map((x: Record<string, any>) => ({ reasonKey: str(x['reasonKey'])!.toLowerCase(), amountHalalas: amount(x['amountHalalas']), count: amount(x['count']) }))
    .sort((a: RideFinanceDebtReason, b: RideFinanceDebtReason) =>
      orderOf(RIDE_DEBT_REASON_ORDER, a.reasonKey) - orderOf(RIDE_DEBT_REASON_ORDER, b.reasonKey));

  return {
    period: str(r['period']) ?? 'today',
    fromUtc: str(r['fromUtc']),
    toUtc: str(r['toUtc']),
    generatedAtUtc: str(r['generatedAtUtc']),
    money: {
      completedTrips: amount(money['completedTrips']),
      fareHalalas: amount(money['fareHalalas']),
      fareExcludingVatHalalas: amount(money['fareExcludingVatHalalas']),
      vatHalalas: amount(money['vatHalalas']),
      commissionHalalas: amount(money['commissionHalalas']),
      driverNetHalalas: amount(money['driverNetHalalas']),
      ...sent('averageCommissionPercent', relayPercent(money, 'averageCommissionPercent')),
    },
    byPaymentMethod,
    ledger: {
      owedByDriversHalalas: amount(ledger['owedByDriversHalalas']),
      driversOwing: amount(ledger['driversOwing']),
      owedToDriversHalalas: amount(ledger['owedToDriversHalalas']),
      driversOwed: amount(ledger['driversOwed']),
      ...sent('netHalalas', relaySigned(ledger, 'netHalalas')),
    },
    riderDebts: {
      openAmountHalalas: amount(debts['openAmountHalalas']),
      openCount: amount(debts['openCount']),
      byReason,
    },
    electronicPayments: {
      paidHalalas: amount(ep['paidHalalas']),
      paidCount: amount(ep['paidCount']),
      pendingHalalas: amount(ep['pendingHalalas']),
      pendingCount: amount(ep['pendingCount']),
      failedHalalas: amount(ep['failedHalalas']),
      failedCount: amount(ep['failedCount']),
      ...sent('paidRatePercent', relayPercent(ep, 'paidRatePercent')),
    },
    ...(refunds
      ? {
        refunds: {
          cardRefundedHalalas: amount(refunds['cardRefundedHalalas']),
          pointsRefundedHalalas: amount(refunds['pointsRefundedHalalas']),
          captainBorneHalalas: amount(refunds['captainBorneHalalas']),
        },
      }
      : {}),
  };
}

// ── Figures the page derives ──────────────────────────────────────────────────

/** Halalas → riyals text with two decimals ("7,408.70"). Numbers stay Latin digits, as elsewhere in Ride. */
export function sar(halalas: number): string {
  return (halalas / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** part ÷ whole × 100 to one decimal; null when whole is 0 (the page shows "—", never NaN or 0%). */
export function percentOf(part: number, whole: number): number | null {
  if (!(whole > 0)) return null;
  return Math.round((part / whole) * 1000) / 10;
}

export function percentText(value: number | null): string {
  return value === null ? '—' : `${value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

export interface RideFinanceFigures {
  /** Each share of the fare: fare = VAT + commission + captains' net (the relay's own split). */
  commissionShare: number | null;
  driverNetShare: number | null;
  vatShare: number | null;
  /** Commission over the fare before VAT: the average rate across the period's rules. */
  averageCommissionRate: number | null;
  /** Each payment method's share of the period's fare, in the relay's order. */
  methodShares: { key: string; share: number | null }[];
  /** Paid links over every link of the period (by count). */
  paidRate: number | null;
  electronicCount: number;
  /** owedToDrivers − owedByDrivers: > 0 Lfeen owes captains, < 0 captains owe Lfeen. */
  ledgerNetHalalas: number;
}

/**
 * TAS-3889: the average commission rate, the paid rate and the ledger net are the relay's (it owns
 * those definitions). The sums below are only the fallback for a relay older than REL-0942 that
 * doesn't send them yet; remove them once REL-0942 is live everywhere.
 */
export function financeFigures(d: RideFinanceDashboard): RideFinanceFigures {
  const m = d.money;
  const ep = d.electronicPayments;
  const electronicCount = ep.paidCount + ep.pendingCount + ep.failedCount;
  return {
    commissionShare: percentOf(m.commissionHalalas, m.fareHalalas),
    driverNetShare: percentOf(m.driverNetHalalas, m.fareHalalas),
    vatShare: percentOf(m.vatHalalas, m.fareHalalas),
    averageCommissionRate: m.averageCommissionPercent !== undefined
      ? m.averageCommissionPercent
      : percentOf(m.commissionHalalas, m.fareExcludingVatHalalas),
    methodShares: d.byPaymentMethod.map((x) => ({ key: x.paymentMethodKey, share: percentOf(x.fareHalalas, m.fareHalalas) })),
    paidRate: ep.paidRatePercent !== undefined ? ep.paidRatePercent : percentOf(ep.paidCount, electronicCount),
    electronicCount,
    ledgerNetHalalas: d.ledger.netHalalas !== undefined
      ? d.ledger.netHalalas
      : d.ledger.owedToDriversHalalas - d.ledger.owedByDriversHalalas,
  };
}

/** TAS-3889: the dashboard query of the reports page (custom range + zone / category when picked). */
export function reportsQuery(filter: RideFinanceExportFilter): RideFinanceQuery {
  const q: RideFinanceQuery = { period: 'custom', from: filter.from, to: filter.to };
  if (filter.zone) q.zone = filter.zone;
  if (filter.category) q.category = filter.category;
  return q;
}

/** Who holds a trip's money: the captain for cash and transfer, Lfeen for card (TAS-3684). */
export function moneyHolder(paymentMethodKey: string): 'captain' | 'lfeen' | null {
  if (paymentMethodKey === 'cash' || paymentMethodKey === 'transfer') return 'captain';
  if (paymentMethodKey === 'card') return 'lfeen';
  return null;
}

// ── Exports ───────────────────────────────────────────────────────────────────

/** Why an export range would be refused, before asking the relay; null when it's fine. */
export function exportRangeProblem(from: string | null | undefined, to: string | null | undefined): 'invalid' | 'order' | 'tooLong' | null {
  if (!isDay(from) || !isDay(to)) return 'invalid';
  if (from > to) return 'order';
  if (daysInRange(from, to) > RIDE_FINANCE_RULES.exportMaxDays) return 'tooLong';
  return null;
}

/** The relay's file name pattern, used when Content-Disposition isn't readable (CORS). */
export function defaultExportFileName(kind: RideFinanceExportKind, filter: RideFinanceExportFilter): string {
  const range = filter.from && filter.to ? `-${filter.from}-${filter.to}` : '';
  return `ride-finance-${kind}${range}.csv`;
}

/** The file name from Content-Disposition (filename* first), else the relay's own pattern. */
export function exportFileName(contentDisposition: string | null, kind: RideFinanceExportKind, filter: RideFinanceExportFilter): string {
  const header = contentDisposition ?? '';
  const star = /filename\*\s*=\s*(?:UTF-8'')?"?([^";]+)"?/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim());
    } catch {
      return star.trim();
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1]?.trim();
  return plain || defaultExportFileName(kind, filter);
}
