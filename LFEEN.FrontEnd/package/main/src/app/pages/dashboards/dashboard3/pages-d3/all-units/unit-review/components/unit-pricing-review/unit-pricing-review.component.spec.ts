import { UnitPricingReviewComponent } from './unit-pricing-review.component';

/**
 * BUG-4181: approve is blocked while the host hasn't set pricing (isConfigured=false),
 * and the base price is checked against the engine ceiling. Getters only — no DI needed.
 */
describe('UnitPricingReviewComponent — isConfigured / maximum price (BUG-4181)', () => {
  const make = (p: Partial<UnitPricingReviewComponent>) =>
    Object.assign(Object.create(UnitPricingReviewComponent.prototype), {
      rejectionNote: '', pricingConfigured: true, basePrice: 300, maxPrice: null, ...p,
    }) as UnitPricingReviewComponent;

  it('configured, no note: approve allowed (unchanged behaviour)', () => {
    expect(make({}).canApprove).toBeTrue();
  });

  it('a rejection note still disables approve (unchanged behaviour)', () => {
    expect(make({ rejectionNote: 'السعر مرتفع' }).canApprove).toBeFalse();
  });

  it('isConfigured=false: approve disabled', () => {
    expect(make({ pricingConfigured: false }).canApprove).toBeFalse();
  });

  it('submitDecision("approved") does nothing while pricing is not configured', () => {
    const dialog = jasmine.createSpyObj('MatDialog', ['open']);
    const c = make({ pricingConfigured: false, isReadOnly: false, unitId: '20' } as any);
    (c as any).dialog = dialog;
    c.submitDecision('approved');
    expect(dialog.open).not.toHaveBeenCalled();
  });

  it('no ceiling → base is always within it', () => {
    expect(make({ maxPrice: null }).baseWithinMax).toBeTrue();
  });

  it('base above the ceiling is flagged', () => {
    expect(make({ basePrice: 600, maxPrice: 500 }).baseWithinMax).toBeFalse();
    expect(make({ basePrice: 500, maxPrice: 500 }).baseWithinMax).toBeTrue();
  });
});

/** BUG-4196: warning in the day-fraction card when the server flags the quarter/half discount order. */
describe('UnitPricingReviewComponent — dayPartitionOrderWarning (BUG-4196)', () => {
  const WARNING_KEY = 'd3.unitReview.pricingView.policies.dayFraction.orderWarning';

  const build = () => {
    const c = Object.create(UnitPricingReviewComponent.prototype) as any;
    c.pricingPolicies = [
      { titleKey: 'dayFraction', subtitleKey: '', icon: '', enabled: false, visible: false,
        rows: [{ labelKey: 'q', enabled: false, value: '-' }, { labelKey: 'h', enabled: false, value: '-' }] },
      { titleKey: 'longStay', subtitleKey: '', icon: '', enabled: false, visible: false,
        rows: [{ labelKey: 'w', enabled: false, value: '-' }, { labelKey: 'm', enabled: false, value: '-' }] },
    ];
    c.platformPolicy = { enabled: false, rows: [] };
    return c;
  };

  const payload = (half: number, quarter: number, quarterActive: boolean, extra: Record<string, unknown>) => ({
    enableDayPartitioning: true,
    dayPartitions: [
      { partitionKey: 'half', discountPercent: half, isActive: true },
      { partitionKey: 'quarter', discountPercent: quarter, isActive: quarterActive },
    ],
    enableLongStayDiscount: false, longStayRules: [], enableChannelPricing: false, channels: [],
    ...extra,
  });

  const warningOf = (data: unknown) => {
    const c = build();
    c.applyPricingPolicies(data);
    return { day: c.pricingPolicies[0].warningKey, longStay: c.pricingPolicies[1].warningKey };
  };

  it('unit 20 (half 65%, quarter 40%, flagged true) → warning on the day-fraction card only', () => {
    const w = warningOf(payload(65, 40, true, { dayPartitionOrderWarning: true }));
    expect(w.day).toBe(WARNING_KEY);
    expect(w.longStay).toBeFalsy();
  });

  it('unit 11 (half 40%, quarter 65%, false) → no warning', () => {
    expect(warningOf(payload(40, 65, true, { dayPartitionOrderWarning: false })).day).toBeNull();
  });

  it('unit 40 (quarter not active, false) → no warning', () => {
    expect(warningOf(payload(65, 40, false, { dayPartitionOrderWarning: false })).day).toBeNull();
  });

  it('field missing (older API) or null → no warning, even if the numbers look inverted', () => {
    expect(warningOf(payload(65, 40, true, {})).day).toBeNull();
    expect(warningOf(payload(65, 40, true, { dayPartitionOrderWarning: null })).day).toBeNull();
  });

  it('a reload with false clears a previous warning', () => {
    const c = build();
    c.applyPricingPolicies(payload(65, 40, true, { dayPartitionOrderWarning: true }));
    c.applyPricingPolicies(payload(40, 65, true, { dayPartitionOrderWarning: false }));
    expect(c.pricingPolicies[0].warningKey).toBeNull();
  });
});
