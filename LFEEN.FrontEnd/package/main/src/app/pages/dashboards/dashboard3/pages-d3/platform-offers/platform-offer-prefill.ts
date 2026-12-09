/**
 * TAS-3223: "Create platform offer" from an opportunity of the CEO dashboard's occupancy
 * forecast opens /platform-offers/create?stayStart=yyyy-MM-dd&stayEnd=yyyy-MM-dd&city=…&from=forecast.
 * The form fills the stay period from it. An offer has no city scope, so the city is only
 * shown to the admin (to pick that city's units under "Scope"), never saved anywhere.
 * Anything malformed is ignored — the form then opens empty, as before.
 */
export interface ForecastOfferPrefill {
  /** datetime-local values, as the form's stay fields hold them. */
  stayStartDate: string;
  stayEndDate: string;
  city: string | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CITY_MAX = 80;

function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function parseForecastOfferPrefill(params: { get(name: string): string | null }): ForecastOfferPrefill | null {
  if (params.get('from') !== 'forecast') return null;
  const start = (params.get('stayStart') ?? '').trim();
  const end = (params.get('stayEnd') ?? '').trim();
  if (!isRealDay(start) || !isRealDay(end) || end < start) return null;
  const city = (params.get('city') ?? '').trim().slice(0, CITY_MAX);
  return {
    // The whole first day to the end of the last one (both days are included).
    stayStartDate: `${start}T00:00`,
    stayEndDate: `${end}T23:59`,
    city: city || null,
  };
}
