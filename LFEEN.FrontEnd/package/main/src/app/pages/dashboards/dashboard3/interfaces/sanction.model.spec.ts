import {
  Sanction,
  activeSanctionOf,
  daysLeft,
  isLiftable,
  liftKindOf,
  riyadhLocalToUtcIso,
  utcToRiyadhLocal,
} from './sanction.model';

function sanction(partial: Partial<Sanction>): Sanction {
  return {
    id: 1, targetType: 'Merchant', accountId: 'a', userId: null, level: 'Suspension', reason: 'r',
    startsAtUtc: '2026-11-29T17:25:44Z', endsAtUtc: '2026-12-06T17:25:43Z', status: 'Active',
    bookingsAction: 'Cancel', cancelledBookingsCount: 0, createdByAdminName: 'x', createdAtUtc: '2026-11-29T17:25:44Z',
    liftedAtUtc: null, liftedByAdminName: null, liftReason: null, liftReasonCode: null, liftedAutomatically: false,
    ...partial,
  };
}

describe('sanction.model (TAS-2552)', () => {
  it('turns a Riyadh wall-clock time into UTC (8:25 PM Riyadh → 17:25Z)', () => {
    expect(riyadhLocalToUtcIso('2026-12-06T20:25')).toBe('2026-12-06T17:25:00.000Z');
    expect(riyadhLocalToUtcIso('2026-12-05T15:00')).toBe('2026-12-05T12:00:00.000Z');
  });

  it('crosses midnight correctly (01:00 Riyadh is the previous UTC day)', () => {
    expect(riyadhLocalToUtcIso('2027-01-01T01:00')).toBe('2026-12-31T22:00:00.000Z');
  });

  it('rejects an empty or malformed value', () => {
    expect(riyadhLocalToUtcIso('')).toBeNull();
    expect(riyadhLocalToUtcIso('6/12/2026')).toBeNull();
  });

  it('round-trips through the datetime-local format', () => {
    expect(utcToRiyadhLocal(new Date('2026-12-06T17:25:00Z'))).toBe('2026-12-06T20:25');
  });

  it('only an active suspension / ban is liftable — never a warning or an expired one', () => {
    expect(isLiftable(sanction({}))).toBeTrue();
    expect(isLiftable(sanction({ level: 'Ban', endsAtUtc: null }))).toBeTrue();
    expect(isLiftable(sanction({ level: 'Warning', status: 'Warning' }))).toBeFalse();
    expect(isLiftable(sanction({ status: 'Expired' }))).toBeFalse();
    expect(isLiftable(sanction({ status: 'Lifted' }))).toBeFalse();
  });

  it('the status card lifts the first active non-warning item of the history', () => {
    const history = [
      sanction({ id: 3, level: 'Warning', status: 'Warning' }),
      sanction({ id: 2, level: 'Ban', status: 'Active' }),
      sanction({ id: 1, status: 'Lifted' }),
    ];
    expect(activeSanctionOf(history)?.id).toBe(2);
    expect(activeSanctionOf([])).toBeNull();
  });

  it('reads the lift kind from liftReasonCode', () => {
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReasonCode: 'Replaced' }))).toBe('Replaced');
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReasonCode: 'SuspensionEnded' }))).toBe('SuspensionEnded');
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReasonCode: 'Admin', liftReason: 'appeal' }))).toBe('Admin');
    expect(liftKindOf(sanction({}))).toBeNull();
  });

  it('falls back on the two fixed English texts for rows without liftReasonCode', () => {
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReason: 'Replaced by a newer action' }))).toBe('Replaced');
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReason: 'Suspension period ended' }))).toBe('SuspensionEnded');
    expect(liftKindOf(sanction({ status: 'Lifted', liftedAtUtc: 'x', liftReason: 'قُبل التظلم' }))).toBe('Admin');
  });

  it('counts the days left of a suspension', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    expect(daysLeft('2026-12-06T17:25:43Z', now)).toBe(4);
    expect(daysLeft('2026-12-02T13:00:00Z', now)).toBe(1);
    expect(daysLeft('2026-12-01T00:00:00Z', now)).toBe(0);
    expect(daysLeft(null, now)).toBe(0);
  });

  it('does not add a day for a suspension that overshoots its duration by minutes (BUG-4101)', () => {
    // «يوم» made at 9:52 pm, ending 10:00 pm next day → 24h 8m.
    const now = Date.parse('2026-12-14T18:52:00Z');
    expect(daysLeft('2026-12-15T19:00:00Z', now)).toBe(1);
    // «3 أيام» made at 9:55 pm, ending 17/12 10:00 pm → 3d 5m.
    expect(daysLeft('2026-12-17T19:00:00Z', Date.parse('2026-12-14T18:55:00Z'))).toBe(3);
    // Exactly N days.
    expect(daysLeft('2026-12-21T18:52:00Z', now)).toBe(7);
    // Under a day (or a minute) still shows 1, never 0, while it is running.
    expect(daysLeft('2026-12-14T23:52:00Z', now)).toBe(1);
    expect(daysLeft('2026-12-14T18:53:00Z', now)).toBe(1);
    // Ended exactly now.
    expect(daysLeft('2026-12-14T18:52:00Z', now)).toBe(0);
  });
});
