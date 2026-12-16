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
