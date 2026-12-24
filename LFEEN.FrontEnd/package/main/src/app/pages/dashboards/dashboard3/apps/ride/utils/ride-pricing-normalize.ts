import { RIDE_PRICING_RULES, RidePricingOption, RidePricingRule, RidePricingRuleState } from '../interfaces/ride-pricing.model';

/**
 * TAS-3596: pricing helpers: reading the relay's versions, a version's state, the fare formula and
 * riyal ↔ halala conversion. Read defensively, like the trips relay.
 */

type Raw = Record<string, any> | null | undefined;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

export function toPricingRule(raw: unknown): RidePricingRule | null {
  const r = obj(raw);
  const zoneCode = str(r?.['zoneCode']) ?? str(r?.['zone']);
  const categoryKey = str(r?.['categoryKey']) ?? str(r?.['category']);
  if (!r || !zoneCode || !categoryKey) return null;
  const effectiveFromUtc = str(r['effectiveFromUtc']);
  const createdAtUtc = str(r['createdAtUtc']);
  return {
    id: str(r['id']) ?? str(r['ruleId']) ?? `${zoneCode}:${categoryKey}:${effectiveFromUtc ?? createdAtUtc ?? ''}`,
    zoneCode,
    categoryKey,
    baseFareHalalas: Math.round(num(r['baseFareHalalas']) ?? 0),
    perKmHalalas: Math.round(num(r['perKmHalalas']) ?? 0),
    perMinuteHalalas: Math.round(num(r['perMinuteHalalas']) ?? 0),
    minimumFareHalalas: Math.round(num(r['minimumFareHalalas']) ?? 0),
    effectiveFromUtc,
    createdAtUtc,
    createdBy: str(r['createdBy']),
    isCurrent: r['isCurrent'] === true,
  };
}

/** The relay may answer a plain list or a page ({ items }). */
export function toPricingRules(raw: unknown): RidePricingRule[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(obj(raw)?.['items']) ? obj(raw)!['items'] : [];
  return (list as unknown[]).map(toPricingRule).filter((x): x is RidePricingRule => !!x);
}

/** Zones / categories from their own lists (code or key + names); unknown shapes are skipped. */
export function toOptions(raw: unknown, codeField: 'code' | 'key'): RidePricingOption[] {
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((x) => obj(x))
    .filter((x): x is Record<string, any> => !!x && !!str(x[codeField]))
    .map((x) => ({
      code: str(x[codeField])!,
      nameAr: str(x['nameAr']),
      nameEn: str(x['nameEn']),
      seats: num(x['seats']),
      isActive: typeof x['isActive'] === 'boolean' ? x['isActive'] : null,
    }));
}

/** When a version starts: its effectiveFrom, else its creation. */
export function startOf(rule: RidePricingRule): number {
  const t = Date.parse(rule.effectiveFromUtc ?? rule.createdAtUtc ?? '');
  return Number.isNaN(t) ? 0 : t;
}

export function ruleState(rule: RidePricingRule, now: number = Date.now()): RidePricingRuleState {
  if (rule.isCurrent) return 'current';
  return startOf(rule) > now ? 'scheduled' : 'past';
}

/** Newest first (by start, then creation), as the relay sends them. */
export function sortRules(list: RidePricingRule[]): RidePricingRule[] {
  return [...list].sort((a, b) => startOf(b) - startOf(a) || Date.parse(b.createdAtUtc ?? '') - Date.parse(a.createdAtUtc ?? ''));
}

/** The price a rider is quoted: max(minimum, base + perKm × km + perMinute × minutes), in halalas. */
export function fareHalalas(
  r: Pick<RidePricingRule, 'baseFareHalalas' | 'perKmHalalas' | 'perMinuteHalalas' | 'minimumFareHalalas'>,
  km: number,
  minutes: number,
): number {
  const raw = r.baseFareHalalas + r.perKmHalalas * Math.max(0, km) + r.perMinuteHalalas * Math.max(0, minutes);
  return Math.round(Math.max(r.minimumFareHalalas, raw));
}

/** "12.5" / "12.50" / "12" riyals → 1250 halalas; null when it isn't a valid amount (≥ 0, ≤ 2 decimals). */
export function riyalsToHalalas(text: string | number | null | undefined): number | null {
  const s = String(text ?? '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return n <= RIDE_PRICING_RULES.maxRiyals * 100 ? n : null;
}

/** 1250 → "12.50". */
export function halalasToRiyals(h: number | null | undefined): string {
  return h === null || h === undefined || !Number.isFinite(h) ? '—' : (h / 100).toFixed(2);
}
