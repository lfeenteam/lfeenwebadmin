import { MetricComparison, RateComparison } from './interfaces/dashboard.model';
import { appLocale } from 'src/app/utils/locale-format.util';

export const EM_DASH = '—';

export function dashboardLocale(lang: string): string {
  return appLocale(lang);
}

export function formatInteger(value: number, lang: string): string {
  return new Intl.NumberFormat(dashboardLocale(lang), { maximumFractionDigits: 0 }).format(value);
}

export function formatDecimal(value: number, lang: string): string {
  return new Intl.NumberFormat(dashboardLocale(lang), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
}

/**
 * Money without a currency symbol; the template renders the riyal icon next to it.
 * Always two decimals ("337.50", "80.00", "0.00") so amounts side by side on the same
 * card share one shape (BUG-3852).
 */
export function formatMoney(value: number, lang: string): string {
  return new Intl.NumberFormat(dashboardLocale(lang), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatRate(value: number, lang: string): string {
  return `${formatDecimal(value, lang)}%`;
}

export type TrendDirection = 'up' | 'down' | 'flat';

export interface Trend {
  text: string;
  direction: TrendDirection;
}

/**
 * null changePercentage means there is nothing to compare with (previous value zero or
 * missing, or no current value) → no trend at all, never 0% or 100% (BUG-3245).
 */
export function relativeTrend(metric: MetricComparison, lang: string): Trend | undefined {
  if (metric.changePercentage == null) return undefined;
  const pct = metric.changePercentage;
  const sign = pct > 0 ? '+' : '';
  return {
    text: `${sign}${formatDecimal(pct, lang)}%`,
    direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  };
}

/**
 * Absolute rate difference, displayed as points ("+1.2 نقطة"), not as growth percent.
 * null = no previous period to compare with → no trend, never "0.0 pts" (BUG-3245).
 */
export function pointsTrend(rate: RateComparison, lang: string): Trend | undefined {
  const pts = rate.changePercentagePoints;
  if (pts == null) return undefined;
  const sign = pts > 0 ? '+' : '';
  return {
    text: `${sign}${formatDecimal(pts, lang)}`,
    direction: pts > 0 ? 'up' : pts < 0 ? 'down' : 'flat',
  };
}
