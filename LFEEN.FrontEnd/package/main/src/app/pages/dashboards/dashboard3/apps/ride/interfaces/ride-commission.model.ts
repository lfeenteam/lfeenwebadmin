/**
 * TAS-3687: Lfeen's commission on Ride trips (api/admin/ride/commission-rules, built in TAS-3683).
 * A rule has a scope (no zone and no category = the platform default) and is never edited or
 * deleted: every change is a new version of its scope. The commission is a share of the fare before
 * VAT; amounts are halalas (100 halalas = 1 SAR) and the page edits riyals.
 */

/** Narrowest wins: zone + category, then zone, then category, then the platform default. */
export type RideCommissionScope = 'platform' | 'zone' | 'category' | 'zone_category';

/** The relay's order of the list (and of the page's groups): platform, zone, category, zone + category. */
export const RIDE_COMMISSION_SCOPES: RideCommissionScope[] = ['platform', 'zone', 'category', 'zone_category'];

/**
 * Which rule wins when several match a trip (TAS-3683): zone + category, then zone, then category,
 * then the platform default. Not the list order: a zone rule beats a category rule.
 */
export const RIDE_COMMISSION_PRECEDENCE: RideCommissionScope[] = ['zone_category', 'zone', 'category', 'platform'];

export interface RideCommissionRule {
  id: string;
  scopeKey: RideCommissionScope;
  /** null = every zone. */
  zoneCode: string | null;
  /** null = every category. */
  categoryKey: string | null;
  version: number;
  /** 0–100, at most two decimals (15.5 = 15.5%). */
  percent: number;
  fixedHalalas: number;
  minimumHalalas: number;
  /** null = no cap. */
  maximumHalalas: number | null;
  effectiveFromUtc: string | null;
  createdAtUtc: string | null;
  createdBy: string | null;
  /** The version running now in its scope. An old one, or one that hasn't started, is false. */
  isCurrent: boolean;
}

export interface RideCommissionList {
  /** false = no platform default: a trip no rule matches is charged no commission. */
  hasPlatformDefault: boolean;
  items: RideCommissionRule[];
}

export interface RideCommissionRuleCreate {
  /** null (with categoryKey null) = the platform default. */
  zoneCode: string | null;
  categoryKey: string | null;
  percent: number;
  fixedHalalas: number;
  minimumHalalas: number;
  maximumHalalas: number | null;
  /** null = starts now; must not be in the past. */
  effectiveFromUtc: string | null;
}

/** How a trip at this fare is charged now, and which rule does it (ruleId null = none, no commission). */
export interface RideCommissionPreview {
  ruleId: string | null;
  ruleScopeKey: RideCommissionScope | null;
  ruleVersion: number | null;
  fareHalalas: number;
  fareExcludingVatHalalas: number;
  vatHalalas: number;
  vatPercent: number;
  commissionHalalas: number;
  driverNetHalalas: number;
}

/** A version's place in its scope's history. */
export type RideCommissionRuleState = 'current' | 'scheduled' | 'past';

/** What a rule needs to work out a commission (a saved version, or the form's numbers). */
export type RideCommissionTerms = Pick<RideCommissionRule, 'percent' | 'fixedHalalas' | 'minimumHalalas' | 'maximumHalalas'>;

export const RIDE_COMMISSION_RULES = {
  /** VAT in Saudi Arabia; the relay's preview sends the one it used (vatPercent). */
  vatPercent: 15,
  /** Highest fixed / minimum / maximum amount the relay takes, in riyals (1,000,000 halalas). */
  maxRiyals: 10000,
  /** The example trip in the preview and the matrix (riyals, VAT included). */
  exampleFareRiyals: 40,
};
