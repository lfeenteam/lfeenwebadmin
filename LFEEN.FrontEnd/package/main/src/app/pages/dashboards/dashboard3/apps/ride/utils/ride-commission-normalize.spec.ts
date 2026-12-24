import { RideCommissionRule } from '../interfaces/ride-commission.model';
import {
  appliesTo, commissionBreakdown, commissionRuleState, parsePercent, percentText, resolveCommissionRule, sameTerms, scopeOf,
  sortCommissionRules, toCommissionList, toCommissionPreview, toCommissionRule,
} from './ride-commission-normalize';

const rule = (over: Partial<RideCommissionRule>): RideCommissionRule => ({
  id: 'x', scopeKey: 'platform', zoneCode: null, categoryKey: null, version: 1, percent: 15,
  fixedHalalas: 0, minimumHalalas: 0, maximumHalalas: null, effectiveFromUtc: null, createdAtUtc: null, createdBy: null, isCurrent: true,
  ...over,
});

describe('ride-commission-normalize (TAS-3687)', () => {
  describe('commissionBreakdown: the guide\'s worked examples', () => {
    it('40 SAR at 15%: 34.78 before VAT, 5.22 VAT, 5.22 commission, 29.56 net', () => {
      expect(commissionBreakdown(4000, rule({ percent: 15 }))).toEqual({
        fareHalalas: 4000, fareExcludingVatHalalas: 3478, vatHalalas: 522, commissionHalalas: 522, driverNetHalalas: 2956,
      });
    });

    it('the preview example: 10% + 1.00 is raised to the 5.00 minimum, net 29.78', () => {
      const b = commissionBreakdown(4000, rule({ percent: 10, fixedHalalas: 100, minimumHalalas: 500 }));
      expect(b.commissionHalalas).toBe(500);
      expect(b.driverNetHalalas).toBe(2978);
    });

    it('applies the maximum after the minimum, and never goes over the fare before VAT', () => {
      expect(commissionBreakdown(100_000, rule({ percent: 18, minimumHalalas: 1000, maximumHalalas: 5000 })).commissionHalalas).toBe(5000);
      expect(commissionBreakdown(1000, rule({ percent: 10, minimumHalalas: 5000 })).commissionHalalas).toBe(870); // capped at 8.70
    });

    it('no rule = no commission (the whole fare before VAT is the captain\'s)', () => {
      const b = commissionBreakdown(4000, null);
      expect(b.commissionHalalas).toBe(0);
      expect(b.driverNetHalalas).toBe(3478);
    });
  });

  describe('resolveCommissionRule: the narrowest scope wins', () => {
    const platform = rule({ id: 'p', scopeKey: 'platform' });
    const zone = rule({ id: 'z', scopeKey: 'zone', zoneCode: 'jeddah' });
    const cat = rule({ id: 'c', scopeKey: 'category', categoryKey: 'luxury' });
    const both = rule({ id: 'zc', scopeKey: 'zone_category', zoneCode: 'riyadh', categoryKey: 'economy' });
    const all = [platform, zone, cat, both];

    it('zone + category, then zone, then category, then the platform default', () => {
      expect(resolveCommissionRule(all, 'riyadh', 'economy')?.id).toBe('zc');
      expect(resolveCommissionRule(all, 'jeddah', 'economy')?.id).toBe('z');
      expect(resolveCommissionRule(all, 'jeddah', 'luxury')?.id).toBe('z'); // a zone rule beats a category rule
      expect(resolveCommissionRule(all, 'riyadh', 'luxury')?.id).toBe('c');
      expect(resolveCommissionRule(all, 'makkah', 'comfort')?.id).toBe('p');
    });

    it('nothing without a platform default where no rule matches', () => {
      expect(resolveCommissionRule([zone, both], 'makkah', 'comfort')).toBeNull();
    });

    it('appliesTo: an empty zone / category covers all', () => {
      expect(appliesTo(zone, 'jeddah', 'anything')).toBeTrue();
      expect(appliesTo(zone, 'riyadh', 'economy')).toBeFalse();
    });
  });

  it('reads the list, keeps the relay\'s order and flag, and works the flag out when missing', () => {
    const list = toCommissionList({
      hasPlatformDefault: true,
      items: [
        { id: 'b', scopeKey: 'zone_category', zoneCode: 'riyadh', categoryKey: 'economy', version: 1, percent: 10, percentBasisPoints: 1000, fixedHalalas: 100, minimumHalalas: 500, maximumHalalas: null, isCurrent: true },
        { id: 'a', scopeKey: 'platform', zoneCode: null, categoryKey: null, version: 2, percent: 15.5, isCurrent: true, createdBy: 'سارة' },
        { nonsense: true },
      ],
    });
    expect(list.hasPlatformDefault).toBeTrue();
    expect(list.items.map((r) => r.id)).toEqual(['a', 'b']);
    expect(list.items[0]).toEqual(jasmine.objectContaining({ percent: 15.5, maximumHalalas: null, createdBy: 'سارة' }));
    expect(toCommissionList([{ scopeKey: 'zone', zoneCode: 'jeddah', percent: 13, isCurrent: true }]).hasPlatformDefault).toBeFalse();
    expect(toCommissionList({ items: [{ percent: 15, isCurrent: true }] }).hasPlatformDefault).toBeTrue();
  });

  it('reads a rule defensively: percent from basis points, scope from zone / category', () => {
    const r = toCommissionRule({ zoneCode: 'riyadh', percentBasisPoints: 1250 })!;
    expect(r.percent).toBe(12.5);
    expect(r.scopeKey).toBe('zone');
    expect(r.fixedHalalas).toBe(0);
    expect(toCommissionRule({ zoneCode: 'riyadh' })).toBeNull();
  });

  it('reads the preview; ruleId null = no rule', () => {
    const p = toCommissionPreview({ ruleId: null, fareHalalas: 4000, fareExcludingVatHalalas: 3478, vatHalalas: 522, vatPercent: 15, commissionHalalas: 0, driverNetHalalas: 3478 })!;
    expect(p.ruleId).toBeNull();
    expect(p.ruleScopeKey).toBeNull();
    expect(p.driverNetHalalas).toBe(3478);
    expect(toCommissionPreview({})).toBeNull();
  });

  it('state: current from the relay, else scheduled (future) or past', () => {
    const now = Date.parse('2026-12-23T10:00:00Z');
    expect(commissionRuleState(rule({ isCurrent: true }), now)).toBe('current');
    expect(commissionRuleState(rule({ isCurrent: false, effectiveFromUtc: '2027-01-01T00:00:00Z' }), now)).toBe('scheduled');
    expect(commissionRuleState(rule({ isCurrent: false, effectiveFromUtc: '2026-11-01T00:00:00Z' }), now)).toBe('past');
  });

  it('sorts by scope (broadest first), then newest version first', () => {
    const sorted = sortCommissionRules([
      rule({ id: 'zc', scopeKey: 'zone_category', zoneCode: 'riyadh', categoryKey: 'economy' }),
      rule({ id: 'p1', version: 1 }),
      rule({ id: 'p2', version: 2 }),
      rule({ id: 'z', scopeKey: 'zone', zoneCode: 'jeddah' }),
    ]);
    expect(sorted.map((r) => r.id)).toEqual(['p2', 'p1', 'z', 'zc']);
  });

  it('parsePercent: 0–100 with at most two decimals (Arabic digits too)', () => {
    expect(parsePercent('15')).toBe(15);
    expect(parsePercent('15.5')).toBe(15.5);
    expect(parsePercent('١٥٫٥')).toBe(15.5);
    expect(parsePercent('15.555')).toBeNull();
    expect(parsePercent('101')).toBeNull();
    expect(parsePercent('-1')).toBeNull();
    expect(parsePercent('')).toBeNull();
    expect(percentText(15.5)).toBe('15.5%');
  });

  it('scopeOf and sameTerms', () => {
    expect(scopeOf(null, null)).toBe('platform');
    expect(scopeOf('riyadh', null)).toBe('zone');
    expect(scopeOf(null, 'economy')).toBe('category');
    expect(scopeOf('riyadh', 'economy')).toBe('zone_category');
    expect(sameTerms(rule({}), rule({ id: 'other' }))).toBeTrue();
    expect(sameTerms(rule({}), rule({ maximumHalalas: 100 }))).toBeFalse();
    expect(sameTerms(null, rule({}))).toBeFalse();
  });
});
