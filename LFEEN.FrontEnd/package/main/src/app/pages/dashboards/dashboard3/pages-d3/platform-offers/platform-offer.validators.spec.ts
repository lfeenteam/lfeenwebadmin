import { FormControl, FormGroup } from '@angular/forms';
import {
  LoadedExpiration,
  daysFromApi,
  daysOfWeekValidator,
  daysToApi,
  offerFormValidator,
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
