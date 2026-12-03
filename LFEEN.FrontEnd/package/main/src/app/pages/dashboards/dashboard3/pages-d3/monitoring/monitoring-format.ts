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
