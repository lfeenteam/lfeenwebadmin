import {
  DashboardForecast,
  DashboardForecastCity,
  DashboardForecastOpportunity,
  DashboardForecastWeek,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';

/**
 * TAS-3223 — pure view logic of the platform occupancy forecast card, kept apart from the
 * component so every rule (city filter, all-cities pooling, not-enough-data) is unit-tested.
 *
 * Every figure comes from GET /api/dashboard/forecast, which is already aggregated (pooled
 * across accounts, never one host's figures). This file only combines cities for the
 * "all cities" view, weighting every percentage by the week's available unit-nights —
 * the same base the backend computes each city's percentages on.
 */

/** The "every city" choice of the city filter. */
export const ALL_CITIES = '';

export interface ForecastCityOption {
  /** The API's city group key (what `city=` and the opportunities use). */
  key: string;
  label: string;
}

export interface ForecastWeekRow {
  periodStart: string;
  periodEnd: string;
  availableUnitNights: number;
  confirmedNights: number;
  confirmed: number;
  low: number;
  mid: number;
  high: number;
  /** null = no history for this season yet: never drawn or shown as zero. */
  historical: number | null;
}

export interface ForecastTotals {
  /** Unit-nights already booked / available over the horizon (the confirmed % is their ratio). */
  confirmedNights: number;
  availableNights: number;
  confirmed: number;
  low: number;
  mid: number;
  high: number;
  historical: number | null;
}

export interface ForecastView {
  weeks: ForecastWeekRow[];
  totals: ForecastTotals | null;
  /** False = no forecast range can be drawn (only confirmed bookings are real). */
  hasEnoughData: boolean;
  /** Cities in this view whose range rests on confirmed bookings alone. */
  thinCities: number;
  cityCount: number;
  availableUnits: number;
  accountCount: number;
  opportunities: DashboardForecastOpportunity[];
}

export function cityLabel(c: { city: string; cityAr: string; cityEn: string }, lang: string): string {
  return ((lang === 'en' ? c.cityEn : c.cityAr) || c.city || '').trim();
}

export function forecastCityOptions(data: DashboardForecast | null, lang: string): ForecastCityOption[] {
  return (data?.cities ?? []).map((c) => ({ key: c.city, label: cityLabel(c, lang) || c.city }));
}

/** A city that left the answer (e.g. after a reload) falls back to every city. */
export function resolveCity(data: DashboardForecast | null, key: string): string {
  if (key === ALL_CITIES) return ALL_CITIES;
  return (data?.cities ?? []).some((c) => c.city === key) ? key : ALL_CITIES;
}

export function buildForecastView(data: DashboardForecast | null, cityKey: string): ForecastView | null {
  if (!data) return null;
  const key = resolveCity(data, cityKey);
  const cities = key === ALL_CITIES ? data.cities ?? [] : (data.cities ?? []).filter((c) => c.city === key);
  const weeks = combineWeeks(cities);
  return {
    weeks,
    totals: totalsOf(weeks),
    hasEnoughData: cities.some((c) => c.hasEnoughData),
    thinCities: cities.filter((c) => !c.hasEnoughData).length,
    cityCount: cities.length,
    availableUnits: cities.reduce((n, c) => n + (c.availableUnits || 0), 0),
    // The same account can list in several cities, so across cities this is an upper bound;
    // the template only uses it per city.
    accountCount: cities.reduce((n, c) => n + (c.accountCount || 0), 0),
    opportunities: (data.opportunities ?? []).filter((o) => key === ALL_CITIES || o.city === key),
  };
}

/** One row per week; several cities are pooled by their available unit-nights. */
export function combineWeeks(cities: DashboardForecastCity[]): ForecastWeekRow[] {
  if (cities.length === 1) return cities[0].weeks.map(toRow);

  const byWeek = new Map<string, { start: string; end: string; parts: DashboardForecastWeek[] }>();
  for (const c of cities) {
    for (const w of c.weeks ?? []) {
      const slot = byWeek.get(w.periodStart) ?? { start: w.periodStart, end: w.periodEnd, parts: [] };
      if (w.periodEnd > slot.end) slot.end = w.periodEnd;
      slot.parts.push(w);
      byWeek.set(w.periodStart, slot);
    }
  }
  return [...byWeek.values()]
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(({ start, end, parts }) => {
      const nights = parts.reduce((n, w) => n + (w.availableUnitNights || 0), 0);
      const confirmedNights = parts.reduce((n, w) => n + (w.confirmedOccupiedUnitNights || 0), 0);
      const withHistory = parts.filter((w) => w.historicalAverageOccupancyPercent != null);
      return {
        periodStart: start,
        periodEnd: end,
        availableUnitNights: nights,
        confirmedNights,
        confirmed: nights > 0 ? (confirmedNights / nights) * 100 : 0,
        low: weighted(parts, (w) => w.forecastLowPercent),
        mid: weighted(parts, (w) => w.forecastMidPercent),
        high: weighted(parts, (w) => w.forecastHighPercent),
        historical: withHistory.length
          ? weighted(withHistory, (w) => w.historicalAverageOccupancyPercent as number)
          : null,
      };
    });
}

function toRow(w: DashboardForecastWeek): ForecastWeekRow {
  return {
    periodStart: w.periodStart,
    periodEnd: w.periodEnd,
    availableUnitNights: w.availableUnitNights,
    confirmedNights: w.confirmedOccupiedUnitNights,
    confirmed: w.confirmedOccupancyPercent,
    low: w.forecastLowPercent,
    mid: w.forecastMidPercent,
    high: w.forecastHighPercent,
    historical: w.historicalAverageOccupancyPercent ?? null,
  };
}

/** Average weighted by available unit-nights (plain average when no week has any). */
function weighted(parts: DashboardForecastWeek[], pick: (w: DashboardForecastWeek) => number): number {
  const nights = parts.reduce((n, w) => n + (w.availableUnitNights || 0), 0);
  if (nights <= 0) return parts.length ? parts.reduce((s, w) => s + (pick(w) || 0), 0) / parts.length : 0;
  return parts.reduce((s, w) => s + (pick(w) || 0) * (w.availableUnitNights || 0), 0) / nights;
}

/** Whole-horizon figures for the stat tiles, pooled the same way. */
export function totalsOf(weeks: ForecastWeekRow[]): ForecastTotals | null {
  if (!weeks.length) return null;
  const nights = weeks.reduce((n, w) => n + w.availableUnitNights, 0);
  const avg = (rows: ForecastWeekRow[], pick: (w: ForecastWeekRow) => number) => {
    const base = rows.reduce((n, w) => n + w.availableUnitNights, 0);
    return base > 0
      ? rows.reduce((s, w) => s + pick(w) * w.availableUnitNights, 0) / base
      : rows.reduce((s, w) => s + pick(w), 0) / rows.length;
  };
  const withHistory = weeks.filter((w) => w.historical != null);
  const confirmedNights = weeks.reduce((n, w) => n + w.confirmedNights, 0);
  return {
    confirmedNights,
    availableNights: nights,
    confirmed: nights > 0 ? (confirmedNights / nights) * 100 : avg(weeks, (w) => w.confirmed),
    low: avg(weeks, (w) => w.low),
    mid: avg(weeks, (w) => w.mid),
    high: avg(weeks, (w) => w.high),
    historical: withHistory.length ? avg(withHistory, (w) => w.historical as number) : null,
  };
}

/** Query params of "Create platform offer" for an opportunity (read by the offer form). */
export function offerQueryParams(o: DashboardForecastOpportunity, lang: string): Record<string, string> {
  return {
    stayStart: o.periodStart,
    stayEnd: o.periodEnd,
    city: cityLabel(o, lang) || o.city,
    from: 'forecast',
  };
}
