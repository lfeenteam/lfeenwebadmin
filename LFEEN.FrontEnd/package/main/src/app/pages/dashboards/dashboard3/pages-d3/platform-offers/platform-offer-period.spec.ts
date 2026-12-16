import { ksaToday, offerDay, offerPeriodLabel, offerPeriodPct } from './platform-offer-period';

// Offer 153 from the report: 9–16 Dec 2026, active.
const offer = {
  offerStartDate: '2026-12-09T00:00:00Z',
  offerEndDate: '2026-12-16T00:00:00Z',
  isActive: true,
  isExpired: false,
};
const at = (iso: string) => new Date(iso).getTime();

describe('offer period on the Saudi calendar (BUG-4185)', () => {
  it('reads only the date part of the API value', () => {
    expect(offerDay('2026-12-16T00:00:00Z')).toBe(offerDay('2026-12-16'));
    expect(offerDay('2026-12-16T18:30:00Z')).toBe(offerDay('2026-12-16'));
    expect(offerDay(null)).toBeNull();
    expect(offerDay('')).toBeNull();
    expect(offerDay('bad')).toBeNull();
  });

  it('switches the Saudi day at 21:00 UTC (midnight Riyadh)', () => {
    expect(ksaToday(at('2026-12-15T20:59:59Z'))).toBe(offerDay('2026-12-15')!);
    expect(ksaToday(at('2026-12-15T21:00:00Z'))).toBe(offerDay('2026-12-16')!);
  });

  it('the last day at 03:19 Riyadh still shows one day left, not "ended"', () => {
    const now = at('2026-12-16T00:19:00Z');
    expect(offerPeriodLabel(offer, now)).toEqual({ key: 'daysLeft', count: 1 });
    expect(offerPeriodPct(offer, now)).toBeLessThan(100);
  });

  it('is still running at 23:59 Riyadh on the last day', () => {
    const now = at('2026-12-16T20:59:00Z');
    expect(offerPeriodLabel(offer, now)).toEqual({ key: 'daysLeft', count: 1 });
    expect(offerPeriodPct(offer, now)).toBeLessThan(100);
  });

  it('ends at midnight Riyadh after the end day', () => {
    const now = at('2026-12-16T21:00:00Z');
    expect(offerPeriodLabel(offer, now)).toEqual({ key: 'ended' });
    expect(offerPeriodPct(offer, now)).toBe(100);
  });

  it('counts the end day: 15 Dec 10:00 Riyadh → two days left', () => {
    expect(offerPeriodLabel(offer, at('2026-12-15T07:00:00Z'))).toEqual({ key: 'daysLeft', count: 2 });
  });

  it('first day → full length left, bar at 0% at 00:00 Riyadh', () => {
    const now = at('2026-12-08T21:00:00Z');
    expect(offerPeriodLabel(offer, now)).toEqual({ key: 'daysLeft', count: 8 });
    expect(offerPeriodPct(offer, now)).toBe(0);
  });

  it('bar is half way at the middle of the period', () => {
    // 8 Saudi days: 9 Dec 00:00 → 17 Dec 00:00 Riyadh; middle = 13 Dec 00:00 Riyadh.
    expect(offerPeriodPct(offer, at('2026-12-12T21:00:00Z'))).toBeCloseTo(50, 5);
  });

  it('starts tomorrow (22:00 Riyadh today) → "starts in 1 day"', () => {
    const o = { ...offer, offerStartDate: '2026-12-17T00:00:00Z', offerEndDate: '2026-12-20T00:00:00Z' };
    const now = at('2026-12-16T19:00:00Z');
    expect(offerPeriodLabel(o, now)).toEqual({ key: 'startsIn', count: 1 });
    expect(offerPeriodPct(o, now)).toBe(0);
  });

  it('a start day that has arrived in Riyadh is running, even before 03:00', () => {
    const o = { ...offer, offerStartDate: '2026-12-17T00:00:00Z', offerEndDate: '2026-12-20T00:00:00Z' };
    expect(offerPeriodLabel(o, at('2026-12-16T22:00:00Z'))).toEqual({ key: 'daysLeft', count: 4 });
  });

  it('one-day offer: running all of that day, then ended', () => {
    const o = { ...offer, offerStartDate: '2026-12-16T00:00:00Z', offerEndDate: '2026-12-16T00:00:00Z' };
    expect(offerPeriodLabel(o, at('2026-12-16T10:00:00Z'))).toEqual({ key: 'daysLeft', count: 1 });
    expect(offerPeriodPct(o, at('2026-12-16T09:00:00Z'))).toBeCloseTo(50, 5);
    expect(offerPeriodLabel(o, at('2026-12-16T21:00:00Z'))).toEqual({ key: 'ended' });
  });

  it('keeps the API status first: isExpired → ended / 100%', () => {
    const o = { ...offer, isExpired: true };
    const now = at('2026-12-12T09:00:00Z');
    expect(offerPeriodLabel(o, now)).toEqual({ key: 'ended' });
    expect(offerPeriodPct(o, now)).toBe(100);
  });

  it('an inactive offer inside its period is "stopped"', () => {
    expect(offerPeriodLabel({ ...offer, isActive: false }, at('2026-12-12T09:00:00Z'))).toEqual({ key: 'stopped' });
  });

  it('no end date → "noEnd" and an empty bar', () => {
    const o = { ...offer, offerEndDate: null };
    const now = at('2026-12-12T09:00:00Z');
    expect(offerPeriodLabel(o, now)).toEqual({ key: 'noEnd' });
    expect(offerPeriodPct(o, now)).toBe(0);
  });

  it('end before start → empty bar', () => {
    const o = { ...offer, offerStartDate: '2026-12-20T00:00:00Z' };
    expect(offerPeriodPct(o, at('2026-12-12T09:00:00Z'))).toBe(0);
  });
});
