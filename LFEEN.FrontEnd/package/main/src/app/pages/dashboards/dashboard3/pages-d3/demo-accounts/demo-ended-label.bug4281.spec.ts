import { demoEndedLabelKey } from './demo-accounts.util';

const WAS_UNTIL = 'd3.demoAccounts.details.wasUntil';
const ENDED_ON = 'd3.demoAccounts.table.endedOn';
// 17/12/2026 00:20 Riyadh — the moment of the report.
const now = new Date('2026-12-16T21:20:00Z').getTime();

describe('demo accounts list: label before the end date (BUG-4281)', () => {
  it('stopped before its end date → "was until", not "ended on" a future date', () => {
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '2026-12-27T10:20:00Z' }, now)).toBe(WAS_UNTIL);
  });

  it('stopped after its end date already passed → "ended on" (06/12, 10/12 in the report)', () => {
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '2026-12-06T10:00:00Z' }, now)).toBe(ENDED_ON);
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '2026-12-10T10:00:00Z' }, now)).toBe(ENDED_ON);
  });

  it('expired → always "ended on"', () => {
    expect(demoEndedLabelKey({ status: 'Expired', expiresAt: '2026-12-10T10:00:00Z' }, now)).toBe(ENDED_ON);
  });

  it('reads an API date with no zone as UTC', () => {
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '2026-12-27T10:20:00' }, now)).toBe(WAS_UNTIL);
    // 21:00 UTC is before "now" (21:20 UTC); read as local time it could land after it.
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '2026-12-16T21:00:00' }, now)).toBe(ENDED_ON);
  });

  it('falls back to "ended on" when the date is missing or unreadable', () => {
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: '' }, now)).toBe(ENDED_ON);
    expect(demoEndedLabelKey({ status: 'Disabled', expiresAt: 'not-a-date' }, now)).toBe(ENDED_ON);
  });
});
