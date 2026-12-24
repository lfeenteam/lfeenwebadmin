/**
 * TAS-3596: Lfeen Ride pricing versions (api/admin/ride/pricing-rules). A version is never edited
 * or deleted: every change is a new version. All amounts are halalas (100 halalas = 1 SAR); the
 * page edits riyals and converts.
 */
export interface RidePricingRule {
  /** The server's id when it sends one; otherwise built from zone, category and start. */
  id: string;
  zoneCode: string;
  categoryKey: string;
  baseFareHalalas: number;
  perKmHalalas: number;
  perMinuteHalalas: number;
  minimumFareHalalas: number;
  /** When the version starts; null = from its creation. */
  effectiveFromUtc: string | null;
  createdAtUtc: string | null;
  createdBy: string | null;
  isCurrent: boolean;
}

export interface RidePricingRuleCreate {
  zoneCode: string;
  categoryKey: string;
  baseFareHalalas: number;
  perKmHalalas: number;
  perMinuteHalalas: number;
  minimumFareHalalas: number;
  /** null = starts now; must not be in the past. */
  effectiveFromUtc: string | null;
}

/** A zone or a category offered in the page's pickers (code + names; names may be missing). */
export interface RidePricingOption {
  code: string;
  nameAr: string | null;
  nameEn: string | null;
  /** Categories only, when the categories list sends it. */
  seats?: number | null;
  /** false = stopped from the zones page (riders don't see it); null = unknown. */
  isActive?: boolean | null;
}

/** A version's place in its zone + category history. */
export type RidePricingRuleState = 'current' | 'scheduled' | 'past';

export const RIDE_PRICING_RULES = {
  /** Highest amount the form accepts, in riyals (the server has the final word). */
  maxRiyals: 10000,
  /** The preview's default example trip. */
  exampleKm: 10,
  exampleMinutes: 20,
  /** The list's example-trip steppers: up to this distance / duration. */
  tripKmMax: 100,
  tripMinMax: 180,
};
