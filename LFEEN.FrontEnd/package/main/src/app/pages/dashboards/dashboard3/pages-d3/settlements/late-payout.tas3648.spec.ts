import { isLatePayout } from './interfaces/settlement.model';

/**
 * TAS-3648: the settlements "Late" chip counts exactly what the dashboard's DELAYED_PAYOUTS
 * insight counts — Pending or Processing, createdAtUtc more than 48 hours ago.
 */
describe('isLatePayout — same rule as the DELAYED_PAYOUTS insight (TAS-3648)', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

  it('Pending 68 hours old is late (PAY-20261217-BD064487, missed by the old 3-day rule)', () => {
    expect(isLatePayout('Pending', hoursAgo(68), now)).toBeTrue();
  });

  it('Processing past 48 hours is late too', () => {
    expect(isLatePayout('Processing', hoursAgo(50), now)).toBeTrue();
  });

  it('exactly 48 hours is not late yet; one second more is', () => {
    expect(isLatePayout('Pending', hoursAgo(48), now)).toBeFalse();
    expect(isLatePayout('Pending', new Date(hoursAgo(48).getTime() - 1000), now)).toBeTrue();
  });

  it('under 48 hours is not late', () => {
    expect(isLatePayout('Pending', hoursAgo(47.9), now)).toBeFalse();
  });

  it('OnHold and Failed are never late, however old (they have FAILED_OR_HELD_PAYOUTS)', () => {
    expect(isLatePayout('OnHold', hoursAgo(24 * 12), now)).toBeFalse();
    expect(isLatePayout('Failed', hoursAgo(24 * 12), now)).toBeFalse();
  });

  it('executed payouts and a missing date are never late', () => {
    expect(isLatePayout('Completed', hoursAgo(100), now)).toBeFalse();
    expect(isLatePayout('PartiallyCompleted', hoursAgo(100), now)).toBeFalse();
    expect(isLatePayout('Pending', null, now)).toBeFalse();
  });
});
