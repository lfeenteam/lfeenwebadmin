import { pickOldestOutstanding } from './interfaces/settlement.model';

/**
 * BUG-4158: the "oldest pending request" card opens the payout its age belongs to. A remainder
 * (A91DD471, created 04/10) waits since its chain's first payout closed (22/09), so it is older
 * than 4335753F (created 23/09) even though its own createdAtUtc is later.
 */
describe('pickOldestOutstanding (BUG-4158)', () => {
  const regular = { id: 'aaaa-4335753f', outstandingSince: new Date('2026-09-23T07:53:54Z') };
  const remainder = { id: '9067A382-REMAINDER', outstandingSince: new Date('2026-09-22T07:06:30Z') };
  const recent = { id: 'cccc-recent', outstandingSince: new Date('2026-12-20T10:00:00Z') };
  const rows = [regular, recent, remainder];

  it('opens the summary payout, matching its id case-insensitively', () => {
    expect(pickOldestOutstanding(rows, '9067a382-remainder')).toBe(remainder);
  });

  it('trusts the summary id even when another row looks older', () => {
    expect(pickOldestOutstanding(rows, 'cccc-recent')).toBe(recent);
  });

  it('without a summary id (older API), opens the row waiting longest — the remainder, not 4335753F', () => {
    expect(pickOldestOutstanding(rows, null)).toBe(remainder);
    expect(pickOldestOutstanding(rows, undefined)).toBe(remainder);
  });

  it('falls back to the longest-waiting row when the summary id is not in the list', () => {
    expect(pickOldestOutstanding(rows, '85800fd0-root-partially-completed')).toBe(remainder);
  });

  it('skips rows without a date and returns null when none has one', () => {
    const undated = { id: 'x', outstandingSince: null };
    expect(pickOldestOutstanding([undated, regular], null)).toBe(regular);
    expect(pickOldestOutstanding([undated], null)).toBeNull();
    expect(pickOldestOutstanding([], 'anything')).toBeNull();
  });
});
