import { FormArray, FormControl, FormGroup } from '@angular/forms';
import {
  LoadedExpiration,
  dayOf,
  daysFromApi,
  daysOfWeekValidator,
  daysToApi,
  exclusionRowValidator,
  offerFormValidator,
  todayDay,
} from './platform-offer.validators';

describe('days of week ↔ API numbers (BUG-3955)', () => {
  it('reads the API numbers (0 = Sunday) as names in week order', () => {
    expect(daysFromApi('1')).toBe('Mon');
    expect(daysFromApi('0,6')).toBe('Sat,Sun');
    expect(daysFromApi(' 5 , 4 ')).toBe('Thu,Fri');
  });
  it('reads "All", empty and null as no day picked', () => {
    expect(daysFromApi('All')).toBe('');
    expect(daysFromApi('all')).toBe('');
    expect(daysFromApi('')).toBe('');
    expect(daysFromApi(null)).toBe('');
  });
  it('keeps names and leaves an unknown token for the validator', () => {
    expect(daysFromApi('sun,Sat')).toBe('Sat,Sun');
    expect(daysFromApi('1,9')).toBe('Mon,9');
    expect(daysOfWeekValidator(new FormControl(daysFromApi('1,9')))).toEqual({ days: true });
  });
  it('a loaded offer passes the validator', () => {
    expect(daysOfWeekValidator(new FormControl(daysFromApi('1')))).toBeNull();
  });
  it('sends names as numbers and no day as "All"', () => {
    expect(daysToApi('Sat,Sun')).toBe('6,0');
    expect(daysToApi('Mon')).toBe('1');
    expect(daysToApi('')).toBe('All');
    expect(daysToApi(null)).toBe('All');
  });
  it('round-trips every stored value', () => {
    ['0', '1', '6,0', '0,1,2,3,4,5,6'].forEach((v) =>
      expect(daysToApi(daysFromApi(v)).split(',').sort().join(',')).toBe(v.split(',').sort().join(',')),
    );
    expect(daysToApi(daysFromApi('All'))).toBe('All');
  });
});

/** Only the fields the expiration rule reads; the other cross-field rules pass on empty values. */
const errorsFor = (
  value: { expirationPolicy: string | null; maxTotalUsage: number | null },
  opts: { create: boolean; loaded?: LoadedExpiration | null } = { create: true },
) => {
  const group = new FormGroup({
    expirationPolicy: new FormControl(value.expirationPolicy),
    maxTotalUsage: new FormControl(value.maxTotalUsage),
  });
  return offerFormValidator(
    () => opts.create,
    () => opts.loaded ?? null,
  )(group)?.['fields'] ?? {};
};

describe('offerFormValidator, expiration policy (BUG-3660 / BUG-3736)', () => {
  describe('create', () => {
    it('no policy chosen (automatic) needs no usage limit', () => {
      expect(errorsFor({ expirationPolicy: null, maxTotalUsage: null })).toEqual({});
    });

    it('"by date" needs no usage limit', () => {
      expect(errorsFor({ expirationPolicy: 'ByDate', maxTotalUsage: null })).toEqual({});
    });

    for (const policy of ['WhicheverFirst', 'ByUsageLimit']) {
      it(`${policy} without a limit shows the error on the policy and on the limit`, () => {
        expect(errorsFor({ expirationPolicy: policy, maxTotalUsage: null })).toEqual({
          expirationPolicy: 'usageLimitRequired',
          maxTotalUsage: 'usageLimitRequired',
        });
      });

      it(`${policy} with a limit of 0 is refused too`, () => {
        expect(errorsFor({ expirationPolicy: policy, maxTotalUsage: 0 }).expirationPolicy).toBe('usageLimitRequired');
      });

      it(`${policy} with a limit above 0 is valid`, () => {
        expect(errorsFor({ expirationPolicy: policy, maxTotalUsage: 5 })).toEqual({});
      });
    }
  });

  describe('edit of an older offer saved as WhicheverFirst with no limit', () => {
    const loaded: LoadedExpiration = { policy: 'WhicheverFirst', maxTotalUsage: null };

    it('stays savable while the policy and the limit are left as loaded', () => {
      expect(errorsFor({ expirationPolicy: 'WhicheverFirst', maxTotalUsage: null }, { create: false, loaded })).toEqual({});
    });

    it('switching to another usage-based policy without a limit is refused', () => {
      expect(
        errorsFor({ expirationPolicy: 'ByUsageLimit', maxTotalUsage: null }, { create: false, loaded }).expirationPolicy,
      ).toBe('usageLimitRequired');
    });

    it('setting a limit of 0 is refused', () => {
      expect(
        errorsFor({ expirationPolicy: 'WhicheverFirst', maxTotalUsage: 0 }, { create: false, loaded }).maxTotalUsage,
      ).toBe('usageLimitRequired');
    });

    it('fixing it (by date, or a limit) is valid', () => {
      expect(errorsFor({ expirationPolicy: 'ByDate', maxTotalUsage: null }, { create: false, loaded })).toEqual({});
      expect(errorsFor({ expirationPolicy: 'WhicheverFirst', maxTotalUsage: 10 }, { create: false, loaded })).toEqual({});
    });
  });

  it('edit of an offer that had a limit: clearing it under a usage policy is refused', () => {
    const loaded: LoadedExpiration = { policy: 'WhicheverFirst', maxTotalUsage: 100 };
    expect(
      errorsFor({ expirationPolicy: 'WhicheverFirst', maxTotalUsage: null }, { create: false, loaded }).expirationPolicy,
    ).toBe('usageLimitRequired');
  });

  it('the loaded exemption never applies on create', () => {
    const loaded: LoadedExpiration = { policy: 'WhicheverFirst', maxTotalUsage: null };
    expect(
      errorsFor({ expirationPolicy: 'WhicheverFirst', maxTotalUsage: null }, { create: true, loaded }).expirationPolicy,
    ).toBe('usageLimitRequired');
  });
});

type DateField = 'offerStartDate' | 'offerEndDate' | 'stayStartDate' | 'stayEndDate';

/** Date fields only; `changed` marks the dates picked in this edit, as setDatePart does. */
const dateErrors = (
  value: Partial<Record<DateField, string>>,
  opts: { create: boolean; changed?: DateField[] },
) => {
  const names: DateField[] = ['offerStartDate', 'offerEndDate', 'stayStartDate', 'stayEndDate'];
  const group = new FormGroup(
    Object.fromEntries(names.map((n) => [n, new FormControl(value[n] ?? '')])),
  );
  opts.changed?.forEach((n) => group.get(n)!.markAsDirty());
  return offerFormValidator(() => opts.create)(group)?.['fields'] ?? {};
};

describe('offerFormValidator, past dates in timing and stay', () => {
  // "Today" is 16 Dec 2026, 10:00.
  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 11, 16, 10, 0));
  });
  afterEach(() => jasmine.clock().uninstall());

  it('rejects past start days on create', () => {
    const f = dateErrors(
      { offerStartDate: '2026-12-15T00:00', offerEndDate: '2026-12-31T00:00', stayStartDate: '2026-12-10T00:00', stayEndDate: '2026-12-20T00:00' },
      { create: true },
    );
    expect(f['offerStartDate']).toBe('startInPast');
    expect(f['stayStartDate']).toBe('startInPast');
    expect(f['offerEndDate']).toBeUndefined();
    expect(f['stayEndDate']).toBeUndefined();
  });
  it('accepts today and later on create', () => {
    const f = dateErrors(
      { offerStartDate: '2026-12-16T00:00', offerEndDate: '2026-12-31T00:00', stayStartDate: '2026-12-16T00:00', stayEndDate: '2026-12-20T00:00' },
      { create: true },
    );
    expect(f).toEqual({});
  });
  it('rejects a past stay end on create', () => {
    expect(
      dateErrors({ stayStartDate: '', stayEndDate: '2026-12-01T00:00' }, { create: true })['stayEndDate'],
    ).toBe('endInPast');
  });
  it('keeps a running offer savable when its past dates are left as loaded', () => {
    expect(
      dateErrors(
        { offerStartDate: '2026-12-01T00:00', offerEndDate: '2026-12-31T00:00', stayStartDate: '2026-12-01T00:00', stayEndDate: '2026-12-31T00:00' },
        { create: false },
      ),
    ).toEqual({});
  });
  it('keeps an ended offer savable when its dates are left as loaded', () => {
    expect(
      dateErrors({ offerStartDate: '2026-09-01T00:00', offerEndDate: '2026-09-30T00:00' }, { create: false }),
    ).toEqual({});
  });
  it('rejects a past day picked in this edit', () => {
    const f = dateErrors(
      { offerStartDate: '2026-12-10T00:00', offerEndDate: '2026-12-31T00:00', stayStartDate: '2026-12-01T00:00', stayEndDate: '2026-12-12T00:00' },
      { create: false, changed: ['offerStartDate', 'stayEndDate'] },
    );
    expect(f['offerStartDate']).toBe('startInPast');
    expect(f['stayEndDate']).toBe('endInPast');
    expect(f['stayStartDate']).toBeUndefined();
  });
  it('lets an edit move the end to today to stop the offer', () => {
    expect(
      dateErrors(
        { offerStartDate: '2026-12-01T00:00', offerEndDate: '2026-12-16T00:00' },
        { create: false, changed: ['offerEndDate'] },
      )['offerEndDate'],
    ).toBeUndefined();
  });
  it('still reports an end before the start first', () => {
    expect(
      dateErrors(
        { offerStartDate: '2026-12-20T00:00', offerEndDate: '2026-12-18T00:00' },
        { create: true },
      )['offerEndDate'],
    ).toBe('endBeforeStart');
  });
});

/** One exclusion row inside a form with the offer period, as the offer form nests it. */
const exclusionErrors = (
  start: string,
  end: string,
  offer: { start?: string; end?: string } = {},
  saved: { id?: number; changed?: 'startDate' | 'endDate' } = {},
) => {
  const row = new FormGroup(
    {
      id: new FormControl<number | null>(saved.id ?? null),
      startDate: new FormControl(start),
      endDate: new FormControl(end),
    },
    { validators: exclusionRowValidator },
  );
  if (saved.changed) row.get(saved.changed)!.markAsDirty();
  new FormGroup({
    offerStartDate: new FormControl(offer.start ?? ''),
    offerEndDate: new FormControl(offer.end ?? ''),
    exclusionPeriods: new FormArray([row]),
  });
  row.updateValueAndValidity();
  return row.errors;
};

describe('exclusion periods are whole days (BUG-4170)', () => {
  // "Today" is 1 Dec 2026 for every case, so the December days below are upcoming.
  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 11, 1, 10, 0));
  });
  afterEach(() => jasmine.clock().uninstall());

  it('reads today as a local day', () => {
    expect(todayDay()).toBe('2026-12-01');
  });
  it('accepts today as an exclusion day', () => {
    expect(exclusionErrors('2026-12-01', '2026-12-01')).toBeNull();
  });
  it('rejects a past day on a new row', () => {
    expect(exclusionErrors('2026-11-30', '2026-12-02')).toEqual({ exclusionPast: true });
    expect(exclusionErrors('2026-11-20', '2026-11-25')).toEqual({ exclusionPast: true });
  });
  it('keeps a saved period that has since passed savable', () => {
    expect(exclusionErrors('2026-09-16', '2026-09-30', {}, { id: 7 })).toBeNull();
  });
  it('rejects a past day the admin changes on a saved period', () => {
    expect(
      exclusionErrors('2026-11-20', '2026-12-05', {}, { id: 7, changed: 'startDate' }),
    ).toEqual({ exclusionPast: true });
    expect(
      exclusionErrors('2026-09-16', '2026-11-25', {}, { id: 7, changed: 'endDate' }),
    ).toEqual({ exclusionPast: true });
  });
  it('lets the admin extend a running saved period whose start has passed', () => {
    expect(
      exclusionErrors('2026-11-20', '2026-12-10', {}, { id: 7, changed: 'endDate' }),
    ).toBeNull();
  });
  it('reads the day of every value shape', () => {
    expect(dayOf('2026-12-15')).toBe('2026-12-15');
    expect(dayOf('2026-12-15T23:30')).toBe('2026-12-15');
    expect(dayOf('2026-09-16T00:00:00')).toBe('2026-09-16');
    expect(dayOf('')).toBe('');
    expect(dayOf(null)).toBe('');
    expect(dayOf('15/12/2026')).toBe('');
  });
  it('accepts the same day for start and end (one excluded night)', () => {
    expect(exclusionErrors('2026-12-15', '2026-12-15')).toBeNull();
  });
  it('accepts a later end day', () => {
    expect(exclusionErrors('2026-12-15', '2026-12-16')).toBeNull();
  });
  it('rejects an end day before the start day', () => {
    expect(exclusionErrors('2026-12-16', '2026-12-15')).toEqual({ exclusionRange: true });
  });
  it('ignores times left on older values', () => {
    expect(exclusionErrors('2026-12-15T23:00', '2026-12-15T00:00')).toBeNull();
  });
  it('waits until both days are picked', () => {
    expect(exclusionErrors('2026-12-15', '')).toBeNull();
  });
  it('compares with the offer period by day, not by hour', () => {
    const offer = { start: '2026-12-15T22:00', end: '2026-12-31T08:00' };
    expect(exclusionErrors('2026-12-15', '2026-12-15', offer)).toBeNull();
    expect(exclusionErrors('2026-12-31', '2026-12-31', offer)).toBeNull();
  });
  it('rejects days outside the offer period', () => {
    const offer = { start: '2026-12-15T00:00', end: '2026-12-31T00:00' };
    expect(exclusionErrors('2026-12-14', '2026-12-16', offer)).toEqual({ exclusionOutside: true });
    expect(exclusionErrors('2026-12-30', '2027-01-01', offer)).toEqual({ exclusionOutside: true });
  });
});
