import type { MerchantSubscriptionLine } from './subscription.model';

/**
 * How a line is charged, as far as the merchant's monthly figure is concerned (BUG-3815):
 * - free:    Free / BuiltIn, or a Paid line priced at 0 — costs nothing.
 * - package: a Paid line with a period — counted in monthlyEquivalentTotal (price ÷ months).
 * - perUse:  a Transaction rate — counted only as the last 30 days' usage (often 0).
 * - pack:    a MessagePack — bought on demand, never counted in monthlyEquivalentTotal.
 */
export type LineChargeKind = 'free' | 'package' | 'perUse' | 'pack';

/**
 * What the multi-line "Fees" cell shows:
 * - free:             every active line is free → «Free».
 * - usage:            nothing monthly, but paid packs / per-operation lines exist → «Usage-based».
 * - monthlyPlusPacks: the monthly figure, plus a note that message packs aren't in it.
 * - monthly:          the monthly figure alone (unchanged behaviour).
 */
export type AccountFeesSummary = 'free' | 'usage' | 'monthlyPlusPacks' | 'monthly';

export function lineChargeKind(line: MerchantSubscriptionLine): LineChargeKind {
  const model = line.billingModel ?? 'Paid';
  if (model === 'Free' || model === 'BuiltIn') return 'free';
  const hasRate = !!line.usageUnitType && line.usageUnitType !== 'None' && typeof line.usageUnitPrice === 'number';
  if (hasRate) return line.usageUnitPrice === 0 ? 'free' : 'perUse';
  if (line.price === 0) return 'free';
  return (line.period ?? '').toLowerCase() === 'messagepack' ? 'pack' : 'package';
}

/** `activeKinds`: the charge kinds of the merchant's currently-active lines only. */
export function accountFeesSummary(activeKinds: LineChargeKind[], monthly: number): AccountFeesSummary {
  // No active line (all lapsed): keep the plain figure, as before.
  if (!activeKinds.length) return 'monthly';
  if (activeKinds.every(k => k === 'free')) return 'free';
  const hasPacks = activeKinds.includes('pack');
  const hasPerUse = activeKinds.includes('perUse');
  if (monthly > 0) return hasPacks ? 'monthlyPlusPacks' : 'monthly';
  return hasPacks || hasPerUse ? 'usage' : 'monthly';
}
