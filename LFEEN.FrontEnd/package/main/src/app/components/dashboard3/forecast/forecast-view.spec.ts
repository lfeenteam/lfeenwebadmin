import {
  ALL_CITIES,
  buildForecastView,
  combineWeeks,
  forecastCityOptions,
  offerQueryParams,
  resolveCity,
  totalsOf,
} from './forecast-view';
import {
  DashboardForecast,
  DashboardForecastCity,
  DashboardForecastWeek,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';

const week = (start: string, end: string, p: Partial<DashboardForecastWeek> = {}): DashboardForecastWeek => ({
  periodStart: start,
  periodEnd: end,
  availableUnitNights: 100,
  confirmedOccupiedUnitNights: 20,
  confirmedOccupancyPercent: 20,
  forecastLowPercent: 30,
  forecastMidPercent: 40,
  forecastHighPercent: 50,
  historicalAverageOccupancyPercent: 60,
  tier: 'OwnHistory',
  ...p,
});

const city = (key: string, ar: string, en: string, weeks: DashboardForecastWeek[], p: Partial<DashboardForecastCity> = {}): DashboardForecastCity => ({
  city: key, cityAr: ar, cityEn: en, availableUnits: 10, accountCount: 4, hasEnoughData: true, weeks, ...p,
});

// Riyadh: 300 unit-nights a week; Jeddah: 100 — so Riyadh weighs 3× in "all cities".
const riyadh = city('riyadh', 'الرياض', 'Riyadh', [
  week('2026-12-10', '2026-12-16', { availableUnitNights: 300, confirmedOccupiedUnitNights: 150, confirmedOccupancyPercent: 50, forecastLowPercent: 55, forecastMidPercent: 60, forecastHighPercent: 70, historicalAverageOccupancyPercent: 65 }),
  week('2026-12-17', '2026-12-23', { availableUnitNights: 300 }),
], { availableUnits: 30, accountCount: 9 });
const jeddah = city('jeddah', 'جدة', 'Jeddah', [
  week('2026-12-10', '2026-12-16', { availableUnitNights: 100, confirmedOccupiedUnitNights: 10, confirmedOccupancyPercent: 10, forecastLowPercent: 15, forecastMidPercent: 20, forecastHighPercent: 30, historicalAverageOccupancyPercent: null }),
  week('2026-12-17', '2026-12-23', { availableUnitNights: 100 }),
], { availableUnits: 10, accountCount: 3 });

const forecast = (p: Partial<DashboardForecast> = {}): DashboardForecast => ({
  asOfUtc: '2026-12-09T08:00:00Z',
  horizonDays: 90,
  cities: [riyadh, jeddah],
  opportunities: [
    { city: 'jeddah', cityAr: 'جدة', cityEn: 'Jeddah', periodStart: '2026-12-17', periodEnd: '2026-12-23', forecastMidPercent: 20, historicalAverageOccupancyPercent: 45, gapPercent: 25 },
    { city: 'riyadh', cityAr: 'الرياض', cityEn: 'Riyadh', periodStart: '2026-12-17', periodEnd: '2026-12-23', forecastMidPercent: 40, historicalAverageOccupancyPercent: 55, gapPercent: 15 },
  ],
  ...p,
});

describe('forecast view (TAS-3223)', () => {
  it('lists the cities in the API order, named in the current language', () => {
    expect(forecastCityOptions(forecast(), 'ar')).toEqual([{ key: 'riyadh', label: 'الرياض' }, { key: 'jeddah', label: 'جدة' }]);
    expect(forecastCityOptions(forecast(), 'en').map((o) => o.label)).toEqual(['Riyadh', 'Jeddah']);
  });

  it('falls back to every city when the selected one is no longer in the answer', () => {
    expect(resolveCity(forecast(), 'jeddah')).toBe('jeddah');
    expect(resolveCity(forecast(), 'abha')).toBe(ALL_CITIES);
    expect(resolveCity(null, 'jeddah')).toBe(ALL_CITIES);
  });

  it('one city: shows the API figures as they are', () => {
    const v = buildForecastView(forecast(), 'jeddah')!;
    expect(v.weeks[0]).toEqual(jasmine.objectContaining({ confirmed: 10, low: 15, mid: 20, high: 30, historical: null }));
    expect(v.opportunities.map((o) => o.city)).toEqual(['jeddah']);
    expect(v.cityCount).toBe(1);
  });

  it('all cities: pools each week by available unit-nights (never a plain average)', () => {
    const [first] = combineWeeks([riyadh, jeddah]);
    expect(first.availableUnitNights).toBe(400);
    expect(first.confirmedNights).toBe(160);
    expect(first.confirmed).toBeCloseTo(40); // 160 / 400, not (50 + 10) / 2 = 30
    expect(first.low).toBeCloseTo((55 * 300 + 15 * 100) / 400);
    expect(first.mid).toBeCloseTo((60 * 300 + 20 * 100) / 400);
    expect(first.high).toBeCloseTo((70 * 300 + 30 * 100) / 400);
  });

  it('all cities: the historical average only uses cities that have one (a missing one is not zero)', () => {
    const [first] = combineWeeks([riyadh, jeddah]);
    expect(first.historical).toBeCloseTo(65); // Jeddah has none this week
    const none = combineWeeks([
      city('a', 'أ', 'A', [week('2026-12-10', '2026-12-16', { historicalAverageOccupancyPercent: null })]),
      city('b', 'ب', 'B', [week('2026-12-10', '2026-12-16', { historicalAverageOccupancyPercent: null })]),
    ]);
    expect(none[0].historical).toBeNull();
  });

  it('keeps weeks in date order', () => {
    const rows = combineWeeks([jeddah, riyadh]);
    expect(rows.map((r) => r.periodStart)).toEqual(['2026-12-10', '2026-12-17']);
  });

  it('whole-horizon totals are pooled the same way', () => {
    const t = totalsOf(combineWeeks([riyadh, jeddah]))!;
    // confirmed nights: (150 + 10) + (20 + 20) = 200 of 800
    expect(t.confirmed).toBeCloseTo(25);
    expect(t.confirmedNights).toBe(200);
    expect(t.availableNights).toBe(800);
    expect(totalsOf([])).toBeNull();
  });

  it('not enough data: flagged when no city in the view has a forecast curve', () => {
    const thin = forecast({ cities: [{ ...jeddah, hasEnoughData: false }] });
    const v = buildForecastView(thin, ALL_CITIES)!;
    expect(v.hasEnoughData).toBeFalse();
    expect(v.thinCities).toBe(1);
    // Confirmed bookings are still real and still shown.
    expect(v.weeks[0].confirmed).toBe(10);
  });

  it('counts the thin cities when only some lack history', () => {
    const v = buildForecastView(forecast({ cities: [riyadh, { ...jeddah, hasEnoughData: false }] }), ALL_CITIES)!;
    expect(v.hasEnoughData).toBeTrue();
    expect(v.thinCities).toBe(1);
  });

  it('an empty answer has no weeks (the card shows "not enough data")', () => {
    const v = buildForecastView(forecast({ cities: [], opportunities: [] }), ALL_CITIES)!;
    expect(v.weeks).toEqual([]);
    expect(v.totals).toBeNull();
  });

  it('builds the "create platform offer" link from an opportunity', () => {
    const o = forecast().opportunities[0];
    expect(offerQueryParams(o, 'ar')).toEqual({ stayStart: '2026-12-17', stayEnd: '2026-12-23', city: 'جدة', from: 'forecast' });
    expect(offerQueryParams(o, 'en')['city']).toBe('Jeddah');
  });
});
