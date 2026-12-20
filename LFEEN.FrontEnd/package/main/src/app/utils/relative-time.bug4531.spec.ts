import { formatRelativeTime, parseApiUtc } from './date-format.util';
import { lpRelative } from 'src/app/pages/dashboards/dashboard3/pages-d3/lfeen-payments/lfeen-payments.model';

/** BUG-4531: relative times must not round up to "60 minutes" / "24 hours", days follow the Riyadh calendar,
 * and an offset ISO (+03:00) must parse instead of disappearing. Riyadh is UTC+3. */
describe('formatRelativeTime (BUG-4531)', () => {
  const at = (iso: string) => Date.parse(iso);
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const auto = (locale: string) => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const always = (locale: string) => new Intl.RelativeTimeFormat(locale, { numeric: 'always' });

  // 21:00 Riyadh on 20 Dec.
  const evening = at('2026-12-20T18:00:00Z');
  // 12:00 Riyadh on 20 Dec.
  const noon = at('2026-12-20T09:00:00Z');

  it('59.7 minutes reads 59 minutes, never 60', () => {
    expect(formatRelativeTime(evening - 59.7 * MIN, 'en', { now: evening })).toBe('59 minutes ago');
    expect(formatRelativeTime(evening - 59.7 * MIN, 'ar', { now: evening })).toBe(auto('ar').format(-59, 'minute'));
  });

  it('exactly one hour reads one hour', () => {
    expect(formatRelativeTime(evening - HOUR, 'en', { now: evening })).toBe('1 hour ago');
  });

  it('23.8 hours back is yesterday by the calendar, never "24 hours ago"', () => {
    expect(formatRelativeTime(evening - 1430 * MIN, 'en', { now: evening })).toBe('yesterday');
    expect(formatRelativeTime(evening - 1430 * MIN, 'ar', { now: evening })).toBe(auto('ar').format(-1, 'day'));
  });

  it('within the same Riyadh day hours are truncated (23.5 h → 23 hours)', () => {
    const lateNight = at('2026-12-20T20:30:00Z'); // 23:30 Riyadh
    expect(formatRelativeTime(at('2026-12-19T21:00:30Z'), 'en', { now: lateNight })).toBe('23 hours ago');
  });

  it('yesterday late evening reads yesterday this morning even if under 24 hours', () => {
    const morning = at('2026-12-20T05:00:00Z'); // 08:00 Riyadh
    expect(formatRelativeTime(at('2026-12-19T20:00:00Z'), 'en', { now: morning })).toBe('yesterday');
  });

  it('1.6 days follows the calendar: yesterday or 2 days ago, never «أول أمس»', () => {
    expect(formatRelativeTime(evening - 1.6 * 24 * HOUR, 'en', { now: evening })).toBe('yesterday');
    expect(formatRelativeTime(noon - 1.6 * 24 * HOUR, 'en', { now: noon })).toBe('2 days ago');
    expect(formatRelativeTime(noon - 1.6 * 24 * HOUR, 'ar', { now: noon })).toBe(always('ar').format(-2, 'day'));
  });

  it('long gaps stay in days', () => {
    expect(formatRelativeTime(noon - 15 * 24 * HOUR, 'en', { now: noon })).toBe('15 days ago');
    expect(formatRelativeTime(noon - 40 * 24 * HOUR, 'en', { now: noon })).toBe('40 days ago');
  });

  it('under a minute: seconds by default, 1 minute with minUnit minute, now at zero', () => {
    expect(formatRelativeTime(noon - 20_000, 'en', { now: noon })).toBe('20 seconds ago');
    expect(formatRelativeTime(noon - 20_000, 'en', { now: noon, minUnit: 'minute' })).toBe('1 minute ago');
    expect(formatRelativeTime(noon, 'en', { now: noon, minUnit: 'minute' })).toBe('1 minute ago');
    expect(formatRelativeTime(noon, 'en', { now: noon })).toBe('now');
  });

  it('future times keep their direction (next attempt)', () => {
    expect(formatRelativeTime(noon + 5.5 * MIN, 'en', { now: noon })).toBe('in 5 minutes');
    expect(formatRelativeTime(noon + 24 * HOUR, 'en', { now: noon })).toBe('tomorrow');
  });
});

describe('parseApiUtc offsets (BUG-4531)', () => {
  it('reads +03:00 as-is instead of appending Z', () => {
    expect(parseApiUtc('2026-12-20T01:59:15+03:00')?.getTime()).toBe(Date.UTC(2026, 11, 19, 22, 59, 15));
  });

  it('still treats a zone-less API time as UTC', () => {
    expect(parseApiUtc('2026-12-20T01:59:15')?.getTime()).toBe(Date.UTC(2026, 11, 20, 1, 59, 15));
    expect(parseApiUtc('2026-12-20T01:59:15Z')?.getTime()).toBe(Date.UTC(2026, 11, 20, 1, 59, 15));
  });
});

describe('lpRelative (BUG-4531)', () => {
  const now = Date.parse('2026-12-20T18:00:00Z');

  it('does not round to 60 minutes or 24 hours', () => {
    expect(lpRelative('2026-12-20T17:00:18Z', 'en', now)).toBe('59 minutes ago');
    expect(lpRelative('2026-12-19T18:10:00Z', 'en', now)).toBe('yesterday');
  });

  it('parses offsets and zone-less values', () => {
    expect(lpRelative('2026-12-20T20:30:00+03:00', 'en', now)).toBe('30 minutes ago');
    expect(lpRelative('2026-12-20T17:30:00', 'en', now)).toBe('30 minutes ago');
  });

  it('counts whole months past 30 days and keeps empty for missing', () => {
    expect(lpRelative('2026-11-05T18:00:00Z', 'en', now)).toBe('last month');
    expect(lpRelative(null, 'en', now)).toBe('');
  });
});
