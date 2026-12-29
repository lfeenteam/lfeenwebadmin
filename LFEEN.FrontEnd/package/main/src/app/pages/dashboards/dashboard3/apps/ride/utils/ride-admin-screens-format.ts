/** TAS-3674: number and date wording shared by the four new admin screens (Latin digits, Riyadh time). */

const locale = (lang: string) => (lang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn');

export function fmtNumber(lang: string, n: number, digits = 0): string {
  return new Intl.NumberFormat(locale(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

export function fmtPercent(lang: string, share: number, digits = 0): string {
  return new Intl.NumberFormat(locale(lang), { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(share);
}

/** A yyyy-mm-dd date as dd/mm/yyyy. */
export function fmtDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

export function fmtDateTime(lang: string, utc: string | null): string {
  const t = Date.parse(utc ?? '');
  if (Number.isNaN(t)) return '';
  return new Intl.DateTimeFormat(locale(lang), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(t));
}

/** Seconds as «38 ث» / «3 د» / «1:10» (the design's short form), through the caller's labels. */
export function fmtDuration(seconds: number, labels: { sec: string; min: string }): string {
  if (seconds < 60) return `${seconds} ${labels.sec}`;
  if (seconds % 60 === 0) return `${seconds / 60} ${labels.min}`;
  // One format for every length: "1 min 10 s", never "1:10" next to "54 s".
  return `${Math.floor(seconds / 60)} ${labels.min} ${seconds % 60} ${labels.sec}`;
}
