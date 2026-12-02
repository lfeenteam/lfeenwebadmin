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
    expect(daysLeft('2026-12-06T17:25:43Z', now)).toBe(5);
    expect(daysLeft('2026-12-02T13:00:00Z', now)).toBe(1);
    expect(daysLeft('2026-12-01T00:00:00Z', now)).toBe(0);
    expect(daysLeft(null, now)).toBe(0);
  });
});
