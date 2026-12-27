import { appLocale, formatAppNumber } from 'src/app/utils/locale-format.util';

// Number / time formatting shared by the monitoring page, its chart and the API drawer.
// Latin digits and thousands grouping in both languages (locale-format.util); times in Riyadh.

const RIYADH_TZ = 'Asia/Riyadh';

export function fmtInt(n: number | null | undefined, lang: string): string {
  return formatAppNumber(Math.round(n ?? 0), lang);
}

export function fmtDecimal(n: number | null | undefined, lang: string, digits = 1): string {
  return formatAppNumber(n ?? 0, lang, { maximumFractionDigits: digits });
}

/** `errorRatePercent` is already a percentage: 0.67 → "0.67%". */
export function fmtPercent(percent: number | null | undefined, lang: string): string {
  const v = percent ?? 0;
  return formatAppNumber(v / 100, lang, { style: 'percent', maximumFractionDigits: v > 0 && v < 0.01 ? 3 : 2 });
}

/** "690 ms" under a second, "1.5 s" from one second, "54 s" from ten. */
export function fmtMs(ms: number | null | undefined, lang: string): string {
  const v = Math.max(0, ms ?? 0);
  if (v < 1000) return `${formatAppNumber(Math.round(v), lang)} ms`;
  return `${formatAppNumber(v / 1000, lang, { maximumFractionDigits: v < 10_000 ? 2 : 1 })} s`;
}

/** A UTC instant in Riyadh time: "3 ديسمبر 2026، 2:05:09 م" (seconds with `withSeconds`). */
export function fmtRiyadhDateTime(utc: string | null | undefined, lang: string, withSeconds = false): string {
  const d = utc ? new Date(utc) : null;
  if (!d || isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(appLocale(lang), {
    timeZone: RIYADH_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  }).format(d);
}

/** Only the time of day in Riyadh: "11:22 ص". */
export function fmtRiyadhTime(utc: string, lang: string): string {
  const d = new Date(utc);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(appLocale(lang), { timeZone: RIYADH_TZ, hour: 'numeric', minute: '2-digit' }).format(d);
}

/**
 * The label of one hourly point in Riyadh time. Within a day only the hour ("2 م");
 * over longer periods the day too ("3 ديس، 2 م"). `long` is the tooltip version.
 */
export function fmtHourLabel(utc: string, lang: string, withDay: boolean, long = false): string {
  const d = new Date(utc);
  if (isNaN(d.getTime())) return utc;
  const options: Intl.DateTimeFormatOptions = {
    timeZone: RIYADH_TZ,
    hour: 'numeric',
    ...(long ? { minute: '2-digit' } : {}),
    ...(withDay || long ? { day: 'numeric', month: 'short' } : {}),
  };
  return new Intl.DateTimeFormat(appLocale(lang), options).format(d);
}

/** Only the day in Riyadh, for the x axis of long periods: "3 ديسمبر" / "Dec 3". */
export function fmtDayLabel(utc: string, lang: string): string {
  const d = new Date(utc);
  if (isNaN(d.getTime())) return utc;
  return new Intl.DateTimeFormat(appLocale(lang), { timeZone: RIYADH_TZ, day: 'numeric', month: 'short' }).format(d);
}

// ---- x-axis labels of the hourly chart (BUG-3871) ----

/** Riyadh is UTC+3 all year (no daylight saving), so hours / days are plain arithmetic. */
const RIYADH_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;
/** Minimum free space between two x-axis labels, in px. */
export const AXIS_LABEL_GAP = 16;

type AxisLabelFormat = 'hour' | 'dayHour' | 'day';
interface AxisStep { hours: number; format: AxisLabelFormat; }

/** Up to a day: the hour only, every 1…12 hours (all divide 24, so labels fall on round hours). */
const SHORT_STEPS: AxisStep[] = [1, 2, 3, 4, 6, 12].map(hours => ({ hours, format: 'hour' as const }));
/** Longer periods: day + hour every 3…12 hours, then the day only every 1…14 days (at midnight). */
const LONG_STEPS: AxisStep[] = [
  ...[3, 6, 12].map(hours => ({ hours, format: 'dayHour' as const })),
  ...[1, 2, 3, 4, 7, 14].map(days => ({ hours: days * 24, format: 'day' as const })),
];

function labelsForStep(points: { hourUtc: string }[], times: number[], step: AxisStep, lang: string): string[] {
  return points.map((p, i) => {
    const t = times[i];
    if (!Number.isFinite(t)) return '';
    const local = t + RIYADH_OFFSET_MS;
    const hour = Math.floor(local / 3_600_000) % 24;
    if (step.format === 'day') {
      const day = Math.floor(local / DAY_MS);
      return hour === 0 && day % (step.hours / 24) === 0 ? fmtDayLabel(p.hourUtc, lang) : '';
    }
    return hour % step.hours === 0 ? fmtHourLabel(p.hourUtc, lang, step.format === 'dayHour') : '';
  });
}

/**
 * One x-axis label per point, '' where no label is drawn. The step is the densest one whose
 * labels still fit side by side in `plotWidth` px with AXIS_LABEL_GAP between them, so a
 * phone gets 3–4 labels and a desktop more. `measure` returns a label's width in px.
 */
export function axisLabelsForWidth(
  points: { hourUtc: string }[],
  lang: string,
  plotWidth: number,
  measure: (text: string) => number,
): string[] {
  if (!points.length) return [];
  const times = points.map(p => Date.parse(p.hourUtc));
  const steps = points.length > 25 ? LONG_STEPS : SHORT_STEPS;
  const pxPerPoint = Math.max(0, plotWidth) / points.length;

  let fallback: string[] | null = null;
  for (const step of steps) {
    const labels = labelsForStep(points, times, step, lang);
    const shown = labels.filter(Boolean);
    if (!shown.length) continue;
    fallback = labels;
    const widest = Math.max(...shown.map(measure));
    if (step.hours * pxPerPoint >= widest + AXIS_LABEL_GAP) return labels;
  }
  // Nothing fits (a very narrow chart): the sparsest step; never a crowded axis.
  return fallback ?? points.map(() => '');
}

/**
 * The requests axis (a count): 25% headroom over the busiest hour (at least 4), split into
 * 3–5 whole steps of 1, 2, 2.5 (from 25 up) or 5 × 10ⁿ, so every tick is a whole number and a
 * bar's height reads right: busiest 1 → 0…5 by 1, 165 → 0…200 by 50 (BUG-4997).
 */
export function countAxis(maxCount: number): { max: number; tickAmount: number } {
  const target = Math.max(4, Number.isFinite(maxCount) ? maxCount : 0) * 1.25;
  for (let mag = 1; ; mag *= 10) {
    for (const m of mag === 1 ? [1, 2, 5] : [1, 2, 2.5, 5]) {
      const step = m * mag;
      const ticks = Math.ceil(target / step);
      if (ticks <= 5) return { max: ticks * step, tickAmount: ticks };
    }
  }
}
