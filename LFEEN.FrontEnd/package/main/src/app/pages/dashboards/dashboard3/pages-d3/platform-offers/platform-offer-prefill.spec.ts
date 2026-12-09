import { convertToParamMap } from '@angular/router';
import { parseForecastOfferPrefill } from './platform-offer-prefill';

const parse = (q: Record<string, string>) => parseForecastOfferPrefill(convertToParamMap(q));

describe('parseForecastOfferPrefill (TAS-3223)', () => {
  it('fills the whole stay period from a forecast opportunity', () => {
    expect(parse({ from: 'forecast', stayStart: '2026-12-17', stayEnd: '2026-12-23', city: 'جدة' })).toEqual({
      stayStartDate: '2026-12-17T00:00',
      stayEndDate: '2026-12-23T23:59',
      city: 'جدة',
    });
  });

  it('a one-day period is valid (end after start)', () => {
    expect(parse({ from: 'forecast', stayStart: '2026-12-17', stayEnd: '2026-12-17' })?.stayEndDate).toBe('2026-12-17T23:59');
  });

  it('ignores links that did not come from the forecast', () => {
    expect(parse({ stayStart: '2026-12-17', stayEnd: '2026-12-23' })).toBeNull();
    expect(parse({})).toBeNull();
  });

  it('ignores malformed, impossible or reversed dates', () => {
    expect(parse({ from: 'forecast', stayStart: '17-12-2026', stayEnd: '2026-12-23' })).toBeNull();
    expect(parse({ from: 'forecast', stayStart: '2026-02-30', stayEnd: '2026-03-02' })).toBeNull();
    expect(parse({ from: 'forecast', stayStart: '2026-12-23', stayEnd: '2026-12-17' })).toBeNull();
    expect(parse({ from: 'forecast', stayStart: '2026-12-17T00:00<script>', stayEnd: '2026-12-23' })).toBeNull();
  });

  it('a missing or blank city is simply not shown; a long one is cut', () => {
    expect(parse({ from: 'forecast', stayStart: '2026-12-17', stayEnd: '2026-12-23', city: '  ' })?.city).toBeNull();
    expect(parse({ from: 'forecast', stayStart: '2026-12-17', stayEnd: '2026-12-23', city: 'x'.repeat(200) })?.city?.length).toBe(80);
  });
});
