import {
  RIDE_COMMISSION_PRECEDENCE, RIDE_COMMISSION_RULES, RIDE_COMMISSION_SCOPES, RideCommissionList, RideCommissionPreview, RideCommissionRule,
  RideCommissionRuleState, RideCommissionScope, RideCommissionTerms,
} from '../interfaces/ride-commission.model';

/**
 * TAS-3687: commission helpers: reading the relay (defensively, like the pricing relay), a version's
 * state, which rule a zone + category falls under, and the commission formula. The relay has the
 * final word on a trip's commission (it is fixed on the trip when it is requested); the page works it
 * out only to show the admin a rule's effect before saving it.
 */

type Raw = Record<string, any> | null | undefined;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
const halalas = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n);
};

/** The scope a zone / category pair makes (both empty = the platform default). */
export function scopeOf(zoneCode: string | null | undefined, categoryKey: string | null | undefined): RideCommissionScope {
  if (zoneCode && categoryKey) return 'zone_category';
  if (zoneCode) return 'zone';
  if (categoryKey) return 'category';
  return 'platform';
}

const isScope = (v: unknown): v is RideCommissionScope => RIDE_COMMISSION_SCOPES.includes(v as RideCommissionScope);

export function toCommissionRule(raw: unknown): RideCommissionRule | null {
  const r = obj(raw);
  if (!r) return null;
  const percent = num(r['percent']) ?? (num(r['percentBasisPoints']) !== null ? num(r['percentBasisPoints'])! / 100 : null);
  if (percent === null) return null;
  const zoneCode = str(r['zoneCode']);
  const categoryKey = str(r['categoryKey']);
  const scopeKey = isScope(r['scopeKey']) ? r['scopeKey'] : scopeOf(zoneCode, categoryKey);
  const version = Math.max(1, Math.round(num(r['version']) ?? 1));
  const effectiveFromUtc = str(r['effectiveFromUtc']);
  return {
    id: str(r['id']) ?? `${scopeKey}:${zoneCode ?? ''}:${categoryKey ?? ''}:${version}`,
    scopeKey,
    zoneCode,
    categoryKey,
    version,
    percent,
    fixedHalalas: halalas(r['fixedHalalas']) ?? 0,
    minimumHalalas: halalas(r['minimumHalalas']) ?? 0,
    maximumHalalas: halalas(r['maximumHalalas']),
    effectiveFromUtc,
    createdAtUtc: str(r['createdAtUtc']),
    createdBy: str(r['createdBy']),
    isCurrent: r['isCurrent'] === true,
  };
}

/**
 * The list: { hasPlatformDefault, items } (a bare array is read as items). Without the flag, the
 * page works it out from the items: a current platform version.
 */
export function toCommissionList(raw: unknown): RideCommissionList {
  const o = obj(raw);
  const list = Array.isArray(raw) ? raw : Array.isArray(o?.['items']) ? o!['items'] : [];
  const items = sortCommissionRules((list as unknown[]).map(toCommissionRule).filter((x): x is RideCommissionRule => !!x));
  const flag = o?.['hasPlatformDefault'];
  return {
    hasPlatformDefault: typeof flag === 'boolean' ? flag : items.some((r) => r.scopeKey === 'platform' && r.isCurrent),
    items,
  };
}

export function toCommissionPreview(raw: unknown): RideCommissionPreview | null {
  const r = obj(raw);
  const fare = halalas(r?.['fareHalalas']);
  if (!r || fare === null) return null;
  const scope = r['ruleScopeKey'];
  return {
    ruleId: str(r['ruleId']),
    ruleScopeKey: isScope(scope) ? scope : null,
    ruleVersion: num(r['ruleVersion']),
    fareHalalas: fare,
    fareExcludingVatHalalas: halalas(r['fareExcludingVatHalalas']) ?? 0,
    vatHalalas: halalas(r['vatHalalas']) ?? 0,
    vatPercent: num(r['vatPercent']) ?? RIDE_COMMISSION_RULES.vatPercent,
    commissionHalalas: halalas(r['commissionHalalas']) ?? 0,
    driverNetHalalas: halalas(r['driverNetHalalas']) ?? 0,
  };
}

/** When a version starts: its effectiveFrom, else its creation. */
export function commissionStartOf(rule: Pick<RideCommissionRule, 'effectiveFromUtc' | 'createdAtUtc'>): number {
  const t = Date.parse(rule.effectiveFromUtc ?? rule.createdAtUtc ?? '');
  return Number.isNaN(t) ? 0 : t;
}

/** The relay marks the running version (isCurrent); any other is waiting to start or over. */
export function commissionRuleState(rule: RideCommissionRule, now: number = Date.now()): RideCommissionRuleState {
  if (rule.isCurrent) return 'current';
  return commissionStartOf(rule) > now ? 'scheduled' : 'past';
}

/** A scope's identity: the same scope over several versions. */
export function scopeId(rule: Pick<RideCommissionRule, 'scopeKey' | 'zoneCode' | 'categoryKey'>): string {
  return `${rule.scopeKey}|${rule.zoneCode ?? ''}|${rule.categoryKey ?? ''}`;
}

/** As the relay sends them: by scope (platform → zone → category → zone + category), then newest version first. */
export function sortCommissionRules(list: RideCommissionRule[]): RideCommissionRule[] {
  const rank = (r: RideCommissionRule) => RIDE_COMMISSION_SCOPES.indexOf(r.scopeKey);
  return [...list].sort((a, b) =>
    rank(a) - rank(b)
    || (a.zoneCode ?? '').localeCompare(b.zoneCode ?? '')
    || (a.categoryKey ?? '').localeCompare(b.categoryKey ?? '')
    || b.version - a.version);
}

/** Whether a rule's scope covers a zone + category. */
export function appliesTo(rule: Pick<RideCommissionRule, 'zoneCode' | 'categoryKey'>, zone: string, category: string): boolean {
  return (!rule.zoneCode || rule.zoneCode === zone) && (!rule.categoryKey || rule.categoryKey === category);
}

/** How strongly a scope wins: 0 = zone + category (first), 3 = the platform default (last). */
export function scopeRank(scope: RideCommissionScope): number {
  return RIDE_COMMISSION_PRECEDENCE.indexOf(scope);
}

/**
 * The rule a trip in this zone + category is charged by, among the running ones (TAS-3683):
 * zone + category, then zone, then category, then the platform default. null = none.
 */
export function resolveCommissionRule<T extends Pick<RideCommissionRule, 'scopeKey' | 'zoneCode' | 'categoryKey'>>(
  running: T[],
  zone: string,
  category: string,
): T | null {
  let best: T | null = null;
  for (const r of running) {
    if (!appliesTo(r, zone, category)) continue;
    if (!best || scopeRank(r.scopeKey) < scopeRank(best.scopeKey)) best = r;
  }
  return best;
}

export interface RideCommissionBreakdown {
  fareHalalas: number;
  fareExcludingVatHalalas: number;
  vatHalalas: number;
  commissionHalalas: number;
  driverNetHalalas: number;
}

/**
 * A fare (VAT included) split as TAS-3683 does: the fare before VAT, then percent × that + fixed,
 * raised to the minimum, cut to the maximum, and never more than the fare before VAT. No rule = no
 * commission. 4000 at 15% → 3478 before VAT, 522 VAT, 522 commission, 2956 net.
 */
export function commissionBreakdown(
  fareHalalas: number,
  terms: RideCommissionTerms | null,
  vatPercent: number = RIDE_COMMISSION_RULES.vatPercent,
): RideCommissionBreakdown {
  const fare = Math.max(0, Math.round(fareHalalas));
  const beforeVat = Math.round((fare * 100) / (100 + vatPercent));
  let commission = 0;
  if (terms) {
    commission = Math.round((beforeVat * terms.percent) / 100) + terms.fixedHalalas;
    commission = Math.max(commission, terms.minimumHalalas);
    if (terms.maximumHalalas !== null) commission = Math.min(commission, terms.maximumHalalas);
    commission = Math.max(0, Math.min(commission, beforeVat));
  }
  return {
    fareHalalas: fare,
    fareExcludingVatHalalas: beforeVat,
    vatHalalas: fare - beforeVat,
    commissionHalalas: commission,
    driverNetHalalas: beforeVat - commission,
  };
}

/** Whether two sets of terms charge the same. */
export function sameTerms(a: RideCommissionTerms | null, b: RideCommissionTerms | null): boolean {
  if (!a || !b) return a === b;
  return a.percent === b.percent && a.fixedHalalas === b.fixedHalalas && a.minimumHalalas === b.minimumHalalas && a.maximumHalalas === b.maximumHalalas;
}

/** "15" / "15.5" / "١٥٫٥" → 15.5; null unless 0–100 with at most two decimals (the relay's rule). */
export function parsePercent(text: string | number | null | undefined): number | null {
  const s = String(text ?? '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= 100 ? n : null;
}

/** 15 → "15%", 15.5 → "15.5%". */
export function percentText(p: number | null | undefined): string {
  return p === null || p === undefined || !Number.isFinite(p) ? '—' : `${Number(p.toFixed(2))}%`;
}
